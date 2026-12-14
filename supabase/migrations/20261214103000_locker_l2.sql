-- L2: private drafts, immutable-until-published snapshots, per-locker membership.
-- Apply only to a reviewed Supabase project. No Auth users or data are seeded.
begin;

create schema locker_private;
revoke all on schema locker_private from public, anon, authenticated, service_role;

create table locker_private.lockers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index lockers_owner_idx on locker_private.lockers(owner_id);

create table locker_private.memberships (
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (locker_id, user_id)
);
create index memberships_user_idx on locker_private.memberships(user_id, locker_id);

-- Conservative server bounds: exactly the non-image L2 fields. The nameplate
-- accepts up to three Unicode code points (UI grapheme parity to be resolved before production).
create function locker_private.valid_config(p_config jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_config) is distinct from 'object' then false else
    coalesce(
      (select count(*) = 7 from jsonb_object_keys(p_config))
      and p_config ?& array['title','albumTitle','theme','nameplate','clothes','cap','visibility']
      and jsonb_typeof(p_config->'title') = 'string'
      and char_length(p_config->>'title') between 1 and 28
      and btrim(p_config->>'title') = p_config->>'title'
      and (p_config->>'title') !~ '[[:cntrl:]]'
      and jsonb_typeof(p_config->'albumTitle') = 'string'
      and char_length(p_config->>'albumTitle') between 1 and 16
      and btrim(p_config->>'albumTitle') = p_config->>'albumTitle'
      and (p_config->>'albumTitle') !~ '[[:cntrl:]]'
      and jsonb_typeof(p_config->'theme') = 'string'
      and p_config->>'theme' in ('paper','sage','mist')
      and jsonb_typeof(p_config->'nameplate') = 'string'
      and char_length(p_config->>'nameplate') <= 3
      and btrim(p_config->>'nameplate') = p_config->>'nameplate'
      and (p_config->>'nameplate') !~ '[[:cntrl:]]'
      and jsonb_typeof(p_config->'clothes') = 'boolean'
      and jsonb_typeof(p_config->'cap') = 'boolean'
      and case when jsonb_typeof(p_config->'visibility') is distinct from 'object' then false else
        (select count(*) = 4 from jsonb_object_keys(p_config->'visibility'))
        and (p_config->'visibility') ?& array['letter','album','guest','diary']
        and jsonb_typeof(p_config->'visibility'->'letter') = 'boolean'
        and jsonb_typeof(p_config->'visibility'->'album') = 'boolean'
        and jsonb_typeof(p_config->'visibility'->'guest') = 'boolean'
        and jsonb_typeof(p_config->'visibility'->'diary') = 'boolean' end,
      false) end;
$$;

create table locker_private.drafts (
  locker_id uuid primary key references locker_private.lockers(id) on delete cascade,
  revision bigint not null check (revision > 0),
  config jsonb not null check (locker_private.valid_config(config))
);
create table locker_private.shared_snapshots (
  locker_id uuid primary key references locker_private.lockers(id) on delete cascade,
  revision bigint not null check (revision > 0),
  config jsonb not null check (locker_private.valid_config(config))
);

-- No client table access: private schema, no direct grants and RLS default deny.
-- Only the narrowly scoped, owner-executed RPCs below cross this boundary.
alter table locker_private.lockers enable row level security;
alter table locker_private.memberships enable row level security;
alter table locker_private.drafts enable row level security;
alter table locker_private.shared_snapshots enable row level security;
revoke all on all tables in schema locker_private from public, anon, authenticated, service_role;

create function locker_private.caller_id() returns uuid
language plpgsql stable set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  -- Also exclude Supabase anonymous-auth sessions (they have role authenticated).
  if v_uid is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authenticated non-anonymous user required';
  end if;
  return v_uid;
end;
$$;

-- This guard locks the parent row, serializing draft writes, publish and removal.
create function locker_private.lock_owner(p_locker_id uuid, p_caller uuid) returns void
language plpgsql set search_path = '' as $$
begin
  perform l.id from locker_private.lockers l
    where l.id = p_locker_id and l.owner_id = p_caller for update;
  if not found then raise exception using errcode = '42501', message = 'locker unavailable'; end if;
end;
$$;
revoke all on all functions in schema locker_private from public, anon, authenticated, service_role;

-- Public RPC has no owner/role parameter. Identity exclusively comes from auth.uid().
create function public.locker_create() returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := locker_private.caller_id(); v_id uuid;
begin
  insert into locker_private.lockers(owner_id) values(v_uid) returning id into v_id;
  return v_id;
end;
$$;

create function public.locker_list() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := locker_private.caller_id(); v_result jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id,
    'role', case when l.owner_id = v_uid then 'owner' else 'member' end,
    'hasShared', s.locker_id is not null) order by l.id), '[]'::jsonb)
  into v_result from locker_private.lockers l
  left join locker_private.shared_snapshots s on s.locker_id = l.id
  where l.owner_id = v_uid or exists (
    select 1 from locker_private.memberships m where m.locker_id = l.id and m.user_id = v_uid);
  return v_result;
end;
$$;

create function public.locker_read(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := locker_private.caller_id(); v_result jsonb;
begin
  select jsonb_build_object('id', l.id, 'role', 'owner', 'draft', d.config,
    'revision', coalesce(d.revision,0), 'sharedRevision', s.revision,
    'members', coalesce((select jsonb_agg(m.user_id order by m.user_id)
      from locker_private.memberships m where m.locker_id = l.id), '[]'::jsonb))
  into v_result from locker_private.lockers l
  left join locker_private.drafts d on d.locker_id = l.id
  left join locker_private.shared_snapshots s on s.locker_id = l.id
  where l.id = p_locker_id and l.owner_id = v_uid;
  if found then return v_result; end if;

  -- One SQL statement checks membership and reads only the published snapshot.
  -- No draft version/title or membership list is disclosed to a member.
  select jsonb_build_object('id', s.locker_id, 'role', 'member',
    'draft', s.config, 'revision', s.revision)
  into v_result from locker_private.shared_snapshots s
  join locker_private.memberships m on m.locker_id = s.locker_id
  where s.locker_id = p_locker_id and m.user_id = v_uid;
  if not found then raise exception using errcode = '42501', message = 'locker unavailable'; end if;
  return v_result;
end;
$$;

create function public.locker_save_draft(p_locker_id uuid, p_config jsonb, p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := locker_private.caller_id(); v_revision bigint;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  if not locker_private.valid_config(p_config) then
    raise exception using errcode = '22023', message = 'invalid photo-free L2 configuration';
  end if;
  select d.revision into v_revision from locker_private.drafts d where d.locker_id = p_locker_id;
  v_revision := coalesce(v_revision,0);
  if p_expected_revision is distinct from v_revision then
    raise exception using errcode = '40001', message = 'draft revision changed; reopen before saving';
  end if;
  insert into locker_private.drafts(locker_id,revision,config) values (p_locker_id,v_revision+1,p_config)
  on conflict (locker_id) do update set revision = excluded.revision, config = excluded.config;
  return public.locker_read(p_locker_id);
end;
$$;

create function public.locker_publish(p_locker_id uuid, p_expected_revision bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := locker_private.caller_id(); v_draft locker_private.drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  select * into v_draft from locker_private.drafts where locker_id = p_locker_id;
  if not found or p_expected_revision is distinct from v_draft.revision then
    raise exception using errcode = '40001', message = 'save and reopen the latest draft before publishing';
  end if;
  insert into locker_private.shared_snapshots(locker_id,revision,config)
    values (p_locker_id,v_draft.revision,v_draft.config)
  on conflict (locker_id) do update set revision = excluded.revision, config = excluded.config;
  return public.locker_read(p_locker_id);
end;
$$;

create function public.locker_remove_member(p_locker_id uuid, p_member_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := locker_private.caller_id();
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  delete from locker_private.memberships where locker_id = p_locker_id and user_id = p_member_id;
  if not found then raise exception using errcode = '42501', message = 'member unavailable'; end if;
  return public.locker_read(p_locker_id);
end;
$$;

-- Supabase/Postgres can grant function execution by default. Explicit whitelist.
revoke all on function public.locker_create() from public, anon, authenticated, service_role;
revoke all on function public.locker_list() from public, anon, authenticated, service_role;
revoke all on function public.locker_read(uuid) from public, anon, authenticated, service_role;
revoke all on function public.locker_save_draft(uuid,jsonb,bigint) from public, anon, authenticated, service_role;
revoke all on function public.locker_publish(uuid,bigint) from public, anon, authenticated, service_role;
revoke all on function public.locker_remove_member(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.locker_create(), public.locker_list(), public.locker_read(uuid),
  public.locker_save_draft(uuid,jsonb,bigint), public.locker_publish(uuid,bigint),
  public.locker_remove_member(uuid,uuid) to authenticated;

-- No insert-member/invite RPC yet. Only a future separately reviewed invitation flow
-- can populate memberships. No user can set owner_id, role or shared JSON directly.
commit;
