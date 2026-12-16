-- Each locker has at most one text diary. Its published copy is independent.
begin;

create table locker_private.diary_drafts (
  locker_id uuid primary key references locker_private.lockers(id) on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  revision bigint not null check (revision > 0),
  version bigint not null check (version >= revision),
  title text not null check (char_length(title) between 1 and 120 and title ~ '[^[:space:]]'),
  body text not null check (char_length(body) between 1 and 2000 and body ~ '[^[:space:]]')
);

create table locker_private.diary_publications (
  locker_id uuid primary key references locker_private.diary_drafts(locker_id) on delete cascade,
  revision bigint not null check (revision > 0),
  title text not null,
  body text not null
);

alter table locker_private.diary_drafts enable row level security;
alter table locker_private.diary_publications enable row level security;
revoke all on locker_private.diary_drafts, locker_private.diary_publications
  from public, anon, authenticated, service_role;

create function public.locker_diary_read_draft(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_result jsonb;
begin
  select case when d.id is not null then
      jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body, 'revision', d.revision,
        'version', d.version, 'publishedRevision', p.revision)
    end into v_result
    from locker_private.lockers l
    left join locker_private.diary_drafts d on d.locker_id = l.id
    left join locker_private.diary_publications p on p.locker_id = l.id
    where l.id = p_locker_id and l.owner_id = v_uid;
  if not found then
    raise exception using errcode = '42501', message = 'diary unavailable';
  end if;
  return v_result;
end;
$$;

-- All writes serialize on the same locker row as membership changes. The
-- version advances on save, publish and unpublish, including across a resend
-- of the same draft revision, so stale publication controls cannot be replayed.
create function public.locker_diary_save_draft(
  p_locker_id uuid, p_title text, p_body text, p_expected_version bigint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_version bigint;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  if p_title is null or char_length(p_title) > 120 or p_title !~ '[^[:space:]]'
    or p_body is null or char_length(p_body) > 2000 or p_body !~ '[^[:space:]]' then
    raise exception using errcode = '22023', message = 'invalid diary title or body';
  end if;
  select version into v_version from locker_private.diary_drafts where locker_id = p_locker_id;
  if p_expected_version is distinct from coalesce(v_version, 0) then
    raise exception using errcode = '40001', message = 'diary version changed';
  end if;
  if v_version is null then
    insert into locker_private.diary_drafts (locker_id, revision, version, title, body)
      values (p_locker_id, 1, 1, p_title, p_body);
  else
    update locker_private.diary_drafts
      set revision = revision + 1, version = version + 1, title = p_title, body = p_body
      where locker_id = p_locker_id;
  end if;
  return public.locker_diary_read_draft(p_locker_id);
end;
$$;

create function public.locker_diary_publish(p_locker_id uuid, p_expected_version bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_draft locker_private.diary_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  select * into v_draft from locker_private.diary_drafts where locker_id = p_locker_id;
  if not found or p_expected_version is distinct from v_draft.version then
    raise exception using errcode = '40001', message = 'diary version changed';
  end if;
  insert into locker_private.diary_publications (locker_id, revision, title, body)
    values (p_locker_id, v_draft.revision, v_draft.title, v_draft.body)
  on conflict (locker_id) do update
    set revision = excluded.revision, title = excluded.title, body = excluded.body;
  update locker_private.diary_drafts set version = version + 1 where locker_id = p_locker_id;
  return public.locker_diary_read_draft(p_locker_id);
end;
$$;

create function public.locker_diary_unpublish(p_locker_id uuid, p_expected_version bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_version bigint;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  select version into v_version from locker_private.diary_drafts where locker_id = p_locker_id;
  if not found or p_expected_version is distinct from v_version then
    raise exception using errcode = '40001', message = 'diary version changed';
  end if;
  delete from locker_private.diary_publications where locker_id = p_locker_id;
  if found then
    update locker_private.diary_drafts set version = version + 1 where locker_id = p_locker_id;
  end if;
  return public.locker_diary_read_draft(p_locker_id);
end;
$$;

-- Only an approved member can distinguish an empty diary from a published one.
-- Read authority and content are evaluated in the same statement.
create function public.locker_diary_read(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_result jsonb;
begin
  select case when p.locker_id is not null then
      jsonb_build_object('title', p.title, 'body', p.body, 'revision', p.revision)
    end into v_result
    from locker_private.memberships m
    left join locker_private.diary_publications p on p.locker_id = m.locker_id
    where m.locker_id = p_locker_id and m.user_id = v_uid;
  if not found then
    raise exception using errcode = '42501', message = 'diary unavailable';
  end if;
  return v_result;
end;
$$;

revoke all on function
  public.locker_diary_read_draft(uuid),
  public.locker_diary_save_draft(uuid, text, text, bigint),
  public.locker_diary_publish(uuid, bigint),
  public.locker_diary_unpublish(uuid, bigint),
  public.locker_diary_read(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.locker_diary_read_draft(uuid),
  public.locker_diary_save_draft(uuid, text, text, bigint),
  public.locker_diary_publish(uuid, bigint),
  public.locker_diary_unpublish(uuid, bigint),
  public.locker_diary_read(uuid)
  to authenticated;

commit;
