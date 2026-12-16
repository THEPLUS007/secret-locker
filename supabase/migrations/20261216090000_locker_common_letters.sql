-- Common letters have their own draft and publication lifecycle.
begin;

create table locker_private.common_letter_drafts (
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  revision bigint not null check (revision > 0),
  title text not null check (char_length(title) between 1 and 120 and title ~ '[^[:space:]]'),
  body text not null check (char_length(body) between 1 and 12000 and body ~ '[^[:space:]]'),
  primary key (locker_id, id)
);

create table locker_private.common_letter_publications (
  locker_id uuid not null,
  id uuid not null,
  revision bigint not null check (revision > 0),
  title text not null,
  body text not null,
  primary key (locker_id, id),
  foreign key (locker_id, id) references locker_private.common_letter_drafts(locker_id, id) on delete cascade
);

alter table locker_private.common_letter_drafts enable row level security;
alter table locker_private.common_letter_publications enable row level security;
revoke all on locker_private.common_letter_drafts, locker_private.common_letter_publications
  from public, anon, authenticated, service_role;

create function public.locker_common_letter_save_draft(
  p_locker_id uuid, p_letter_id uuid, p_title text, p_body text, p_expected_revision bigint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_draft locker_private.common_letter_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  if p_title is null or char_length(p_title) > 120 or p_title !~ '[^[:space:]]'
    or p_body is null or char_length(p_body) > 12000 or p_body !~ '[^[:space:]]' then
    raise exception using errcode = '22023', message = 'invalid common letter title or body';
  end if;

  if p_letter_id is null then
    if p_expected_revision is distinct from 0 then
      raise exception using errcode = '40001', message = 'common letter revision changed';
    end if;
    insert into locker_private.common_letter_drafts (locker_id, revision, title, body)
      values (p_locker_id, 1, p_title, p_body) returning * into v_draft;
  else
    select * into v_draft from locker_private.common_letter_drafts
      where locker_id = p_locker_id and id = p_letter_id;
    if not found then
      raise exception using errcode = '42501', message = 'common letter unavailable';
    end if;
    if p_expected_revision is distinct from v_draft.revision then
      raise exception using errcode = '40001', message = 'common letter revision changed';
    end if;
    update locker_private.common_letter_drafts
      set revision = v_draft.revision + 1, title = p_title, body = p_body
      where locker_id = p_locker_id and id = p_letter_id returning * into v_draft;
  end if;
  return jsonb_build_object('id', v_draft.id, 'revision', v_draft.revision);
end;
$$;

create function public.locker_common_letter_publish(
  p_locker_id uuid, p_letter_id uuid, p_expected_revision bigint
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_draft locker_private.common_letter_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  select * into v_draft from locker_private.common_letter_drafts
    where locker_id = p_locker_id and id = p_letter_id;
  if not found then
    raise exception using errcode = '42501', message = 'common letter unavailable';
  end if;
  if p_expected_revision is distinct from v_draft.revision then
    raise exception using errcode = '40001', message = 'common letter revision changed';
  end if;

  insert into locker_private.common_letter_publications (locker_id, id, revision, title, body)
    values (v_draft.locker_id, v_draft.id, v_draft.revision, v_draft.title, v_draft.body)
  on conflict (locker_id, id) do update
    set revision = excluded.revision, title = excluded.title, body = excluded.body;
  return jsonb_build_object('id', v_draft.id, 'revision', v_draft.revision);
end;
$$;

create function public.locker_common_letter_draft_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_results jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'title', d.title, 'revision', d.revision, 'publishedRevision', p.revision
    ) order by d.id) filter (where d.id is not null), '[]'::jsonb)
    into v_results
    from locker_private.lockers l
    left join locker_private.common_letter_drafts d on d.locker_id = l.id
    left join locker_private.common_letter_publications p on (p.locker_id, p.id) = (d.locker_id, d.id)
    where l.id = p_locker_id and l.owner_id = v_uid
    group by l.id;
  if not found then
    raise exception using errcode = '42501', message = 'common letter unavailable';
  end if;
  return v_results;
end;
$$;

create function public.locker_common_letter_draft_read(p_locker_id uuid, p_letter_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_result jsonb;
begin
  select jsonb_build_object('id', d.id, 'title', d.title, 'body', d.body,
      'revision', d.revision, 'publishedRevision', p.revision)
    into v_result from locker_private.lockers l
    join locker_private.common_letter_drafts d on d.locker_id = l.id
    left join locker_private.common_letter_publications p on (p.locker_id, p.id) = (d.locker_id, d.id)
    where l.id = p_locker_id and l.owner_id = v_uid and d.id = p_letter_id;
  if not found then
    raise exception using errcode = '42501', message = 'common letter unavailable';
  end if;
  return v_result;
end;
$$;

-- Membership and content are checked in the same statement. A valid member with
-- no publications gets an empty list. Other callers get the same absent response.
create function public.locker_common_letter_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_results jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'revision', p.revision)
    order by p.id) filter (where p.id is not null), '[]'::jsonb)
    into v_results from locker_private.memberships m
    left join locker_private.common_letter_publications p on p.locker_id = m.locker_id
    where m.locker_id = p_locker_id and m.user_id = v_uid
    group by m.locker_id;
  if not found then
    raise exception using errcode = '42501', message = 'common letter unavailable';
  end if;
  return v_results;
end;
$$;

create function public.locker_common_letter_read(p_locker_id uuid, p_letter_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_result jsonb;
begin
  select jsonb_build_object('id', p.id, 'title', p.title, 'body', p.body, 'revision', p.revision)
    into v_result from locker_private.common_letter_publications p
    join locker_private.memberships m on m.locker_id = p.locker_id
    where p.locker_id = p_locker_id and p.id = p_letter_id and m.user_id = v_uid;
  if not found then
    raise exception using errcode = '42501', message = 'common letter unavailable';
  end if;
  return v_result;
end;
$$;

revoke all on function
  public.locker_common_letter_save_draft(uuid, uuid, text, text, bigint),
  public.locker_common_letter_publish(uuid, uuid, bigint),
  public.locker_common_letter_draft_list(uuid),
  public.locker_common_letter_draft_read(uuid, uuid),
  public.locker_common_letter_list(uuid),
  public.locker_common_letter_read(uuid, uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.locker_common_letter_save_draft(uuid, uuid, text, text, bigint),
  public.locker_common_letter_publish(uuid, uuid, bigint),
  public.locker_common_letter_draft_list(uuid),
  public.locker_common_letter_draft_read(uuid, uuid),
  public.locker_common_letter_list(uuid),
  public.locker_common_letter_read(uuid, uuid)
  to authenticated;

commit;
