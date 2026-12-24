begin;

-- Leave the original RPC available to already deployed clients.
create function public.locker_invite_page(
  p_locker_id uuid,p_history boolean,p_before uuid default null,p_recipient_search text default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_now timestamptz;
  v_cursor locker_private.invitations%rowtype;
  v_recipient uuid;
  v_suffix text;
  v_rows jsonb;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  v_now:=clock_timestamp();
  if p_history is null or (not p_history and p_before is not null) then
    raise exception using errcode='22023',message='invalid invite page';
  end if;
  if p_recipient_search is not null then
    if not p_history or length(p_recipient_search)>36 then
      raise exception using errcode='22023',message='invalid recipient search';
    end if;
    if length(p_recipient_search)=8 and p_recipient_search ~ '^[0-9A-Fa-f]{8}$' then
      v_suffix:=lower(p_recipient_search);
    elsif p_recipient_search ~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$' then
      v_recipient:=p_recipient_search::uuid;
    else
      raise exception using errcode='22023',message='invalid recipient search';
    end if;
  end if;
  if p_before is not null then
    select * into v_cursor from locker_private.invitations
      where id=p_before and locker_id=p_locker_id
        and (status not in ('issued','pending') or expires_at<=v_now)
        and (v_recipient is null or recipient_id=v_recipient)
        and (v_suffix is null or right(recipient_id::text,8)=v_suffix);
    if not found then raise exception using errcode='42501',message='invite page unavailable'; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'recipientId',i.recipient_id,'status',
    case when i.status in ('issued','pending') and i.expires_at<=v_now then 'expired' else i.status end,
    'expiresAt',i.expires_at) order by i.pending desc,i.created_at desc,i.id desc),'[]'::jsonb)
    into v_rows
  from (
    select id,recipient_id,status,expires_at,created_at,
      (not p_history and status='pending') as pending
    from locker_private.invitations
    where locker_id=p_locker_id and ((status in ('issued','pending') and expires_at>v_now) <> p_history)
      and (v_recipient is null or recipient_id=v_recipient)
      and (v_suffix is null or right(recipient_id::text,8)=v_suffix)
      and (p_before is null or (created_at,id)<(v_cursor.created_at,p_before))
    order by pending desc,created_at desc,id desc
    limit case when p_history then 21 else 20 end
  ) i;
  return jsonb_build_object('rows',v_rows - 20,'next',
    case when p_history and jsonb_array_length(v_rows)>20 then v_rows->19->'id' end);
end;
$$;
revoke all on function public.locker_invite_page(uuid,boolean,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.locker_invite_page(uuid,boolean,uuid,text) to authenticated;

commit;
