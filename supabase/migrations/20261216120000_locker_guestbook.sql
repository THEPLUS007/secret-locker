begin;

create table locker_private.guestbook_entries (
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  body text not null check (char_length(body) between 1 and 80 and body ~ '[^[:space:]]'
    and body !~ '[[:cntrl:]]' and body !~ U&'[\0085\2028\2029]'),
  visibility text not null default 'owner' check (visibility in ('owner', 'group')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (locker_id, id)
);

create index guestbook_entries_page_idx
  on locker_private.guestbook_entries (locker_id, created_at desc, id desc);
create index guestbook_entries_group_page_idx
  on locker_private.guestbook_entries (locker_id, created_at desc, id desc)
  where visibility = 'group';

-- A receipt is scoped to the authenticated author and locker. It has no link
-- to the entry, body or visibility, and survives entry deletion so a retry
-- cannot re-create removed content.
create table locker_private.guestbook_receipts (
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  primary key (locker_id, author_id, request_id)
);
create index guestbook_receipts_author_idx on locker_private.guestbook_receipts (author_id);

alter table locker_private.guestbook_entries enable row level security;
alter table locker_private.guestbook_receipts enable row level security;
revoke all on locker_private.guestbook_entries, locker_private.guestbook_receipts
  from public, anon, authenticated, service_role;

create function public.locker_guestbook_submit(
  p_locker_id uuid, p_request_id uuid, p_body text, p_visibility text default 'owner'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_body text := btrim(p_body);
begin
  -- Only a member can lock the locker used by approval, removal and deletion.
  -- Check again after taking the lock in case we waited for a removal.
  perform 1 from locker_private.lockers l
    join locker_private.memberships m on m.locker_id = l.id
    where l.id = p_locker_id and m.user_id = v_uid
    for update of l;
  if not found or not exists (select 1 from locker_private.memberships
    where locker_id = p_locker_id and user_id = v_uid) then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  if p_request_id is null or p_visibility is null or p_visibility not in ('owner','group')
    or v_body is null or char_length(v_body) not between 1 and 80 or v_body !~ '[^[:space:]]'
    or v_body ~ '[[:cntrl:]]' or v_body ~ U&'[\0085\2028\2029]' then
    raise exception using errcode = '22023', message = 'invalid guestbook entry';
  end if;

  insert into locker_private.guestbook_receipts (locker_id, author_id, request_id)
    values (p_locker_id, v_uid, p_request_id) on conflict do nothing;
  if found then
    insert into locker_private.guestbook_entries (locker_id, body, visibility)
      values (p_locker_id, v_body, p_visibility);
  end if;
  -- Re-using the same request ID acknowledges the first accepted submission.
  -- It never updates that entry or returns a link to either visibility.
  return '{"ok":true}'::jsonb;
end;
$$;

create function public.locker_guestbook_list(
  p_locker_id uuid, p_before_created_at timestamptz default null, p_before_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_owner boolean;
  v_result jsonb;
begin
  select l.owner_id = v_uid into v_owner from locker_private.lockers l
    where l.id = p_locker_id and (l.owner_id = v_uid or exists (
      select 1 from locker_private.memberships m where m.locker_id = l.id and m.user_id = v_uid
    ));
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception using errcode = '22023', message = 'invalid guestbook cursor';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'body', e.body,
    'visibility', e.visibility, 'createdAt', e.created_at)
    order by e.created_at desc, e.id desc), '[]'::jsonb) into v_result
  from (select id, body, visibility, created_at from locker_private.guestbook_entries
    where locker_id = p_locker_id and (v_owner or visibility = 'group')
      and (p_before_id is null or (created_at, id) < (p_before_created_at, p_before_id))
    order by created_at desc, id desc limit 30) e;
  return v_result;
end;
$$;

create function public.locker_guestbook_read(p_locker_id uuid, p_entry_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_result jsonb;
begin
  select jsonb_build_object('id', e.id, 'body', e.body, 'visibility', e.visibility, 'createdAt', e.created_at)
    into v_result from locker_private.guestbook_entries e
    join locker_private.lockers l on l.id = e.locker_id
    where l.id = p_locker_id and e.id = p_entry_id and (l.owner_id = v_uid or (
      e.visibility = 'group' and exists (select 1 from locker_private.memberships m
        where m.locker_id = l.id and m.user_id = v_uid)));
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  return v_result;
end;
$$;

create function public.locker_guestbook_delete(p_locker_id uuid, p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
begin
  perform locker_private.lock_owner(p_locker_id, v_uid);
  delete from locker_private.guestbook_entries where locker_id = p_locker_id and id = p_entry_id;
  if not found then
    raise exception using errcode = '42501', message = 'locker unavailable';
  end if;
  return '{"ok":true}'::jsonb;
end;
$$;

revoke all on function
  public.locker_guestbook_submit(uuid, uuid, text, text),
  public.locker_guestbook_list(uuid, timestamptz, uuid),
  public.locker_guestbook_read(uuid, uuid),
  public.locker_guestbook_delete(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.locker_guestbook_submit(uuid, uuid, text, text),
  public.locker_guestbook_list(uuid, timestamptz, uuid),
  public.locker_guestbook_read(uuid, uuid),
  public.locker_guestbook_delete(uuid, uuid)
  to authenticated;

commit;
