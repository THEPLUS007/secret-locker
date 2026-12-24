begin;

-- Old submissions had no author relationship. Leave them intact and retain
-- their original visibility. New rows bind to one approved membership period,
-- without returning an author ID or reviving its capability on reapproval.
alter table locker_private.guestbook_entries add column author_membership_id uuid;

create or replace function public.locker_guestbook_submit(
  p_locker_id uuid, p_request_id uuid, p_body text, p_visibility text default 'owner'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_body text := btrim(p_body);
  v_membership uuid;
begin
  -- Only a member can lock the locker used by approval, removal and deletion.
  -- Check again after taking the lock in case we waited for a removal.
  perform 1 from locker_private.lockers l
    join locker_private.memberships m on m.locker_id = l.id
    where l.id = p_locker_id and m.user_id = v_uid
    for update of l;
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  select membership_instance_id into v_membership from locker_private.memberships
    where locker_id = p_locker_id and user_id = v_uid;
  if not found then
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
    insert into locker_private.guestbook_entries (locker_id, body, visibility, author_membership_id)
      values (p_locker_id, v_body, p_visibility, v_membership);
  end if;
  -- Re-using the same request ID acknowledges the first accepted submission.
  -- It never updates that entry or returns a link to either visibility.
  return '{"ok":true}'::jsonb;
end;
$$;

create function public.locker_guestbook_list_v2(
  p_locker_id uuid, p_before_created_at timestamptz default null, p_before_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_owner boolean;
  v_membership uuid;
  v_result jsonb;
begin
  select l.owner_id = v_uid, m.membership_instance_id into v_owner, v_membership
    from locker_private.lockers l left join locker_private.memberships m
      on m.locker_id = l.id and m.user_id = v_uid
    where l.id = p_locker_id and (l.owner_id = v_uid or m.user_id is not null);
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception using errcode = '22023', message = 'invalid guestbook cursor';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'body', e.body,
    'visibility', e.visibility, 'createdAt', e.created_at,
    'canDelete', v_owner or coalesce(e.author_membership_id = v_membership,false))
    order by e.created_at desc, e.id desc), '[]'::jsonb) into v_result
  from (select id, body, visibility, created_at, author_membership_id from locker_private.guestbook_entries
    where locker_id = p_locker_id and (v_owner or visibility = 'group' or author_membership_id = v_membership)
      and (p_before_id is null or (created_at, id) < (p_before_created_at, p_before_id))
    order by created_at desc, id desc limit 30) e;
  return v_result;
end;
$$;

create or replace function public.locker_guestbook_read(p_locker_id uuid, p_entry_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_result jsonb;
begin
  select jsonb_build_object('id', e.id, 'body', e.body, 'visibility', e.visibility, 'createdAt', e.created_at)
    into v_result from locker_private.guestbook_entries e
    join locker_private.lockers l on l.id = e.locker_id
    where l.id = p_locker_id and e.id = p_entry_id and (l.owner_id = v_uid or (
      exists (select 1 from locker_private.memberships m
        where m.locker_id = l.id and m.user_id = v_uid
          and (e.visibility = 'group' or e.author_membership_id = m.membership_instance_id))));
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  return v_result;
end;
$$;

create or replace function public.locker_guestbook_delete(p_locker_id uuid, p_entry_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := locker_private.caller_id();
  v_owner boolean;
  v_membership uuid;
begin
  -- Serialize with removal before checking the current membership period.
  select l.owner_id = v_uid into v_owner from locker_private.lockers l
    where l.id = p_locker_id and (l.owner_id = v_uid or exists (
      select 1 from locker_private.memberships m where m.locker_id = l.id and m.user_id = v_uid
    )) for update of l;
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  select membership_instance_id into v_membership from locker_private.memberships
    where locker_id = p_locker_id and user_id = v_uid;
  delete from locker_private.guestbook_entries
    where locker_id = p_locker_id and id = p_entry_id and (v_owner or author_membership_id = v_membership);
  if not found then
    raise exception using errcode = '42501', message = 'guestbook unavailable';
  end if;
  return '{"ok":true}'::jsonb;
end;
$$;

revoke all on function public.locker_guestbook_list_v2(uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.locker_guestbook_list_v2(uuid,timestamptz,uuid) to authenticated;

commit;
