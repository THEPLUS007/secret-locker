-- L3: recipient-bound, one-time request links; only the locker owner approves membership.
-- No data or accounts are seeded. Apply after L2 only in a separately approved project.
begin;

create table locker_private.invitations (
  id uuid primary key default gen_random_uuid(),
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  token_hash bytea not null unique check(octet_length(token_hash)=32),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  status text not null default 'issued' check(status in ('issued','pending','approved','rejected','revoked','expired')),
  check(expires_at>created_at and expires_at<=created_at+interval '24 hours')
);
create index invitations_locker_created_idx on locker_private.invitations(locker_id,created_at desc);
create unique index invitations_live_recipient_idx on locker_private.invitations(locker_id,recipient_id) where status in ('issued','pending');
alter table locker_private.invitations enable row level security;
revoke all on locker_private.invitations from public, anon, authenticated, service_role;

create function public.locker_invite_create(p_locker_id uuid,p_recipient_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_now timestamptz; v_token text; v_id uuid;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  v_now:=clock_timestamp();
  if p_recipient_id is null or p_recipient_id=v_uid or not exists(select 1 from auth.users u where u.id=p_recipient_id)
    or exists(select 1 from locker_private.memberships m where m.locker_id=p_locker_id and m.user_id=p_recipient_id) then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  update locker_private.invitations set status='expired'
    where locker_id=p_locker_id and status in ('issued','pending') and expires_at<=v_now;
  if exists(select 1 from locker_private.invitations i where i.locker_id=p_locker_id and i.recipient_id=p_recipient_id and i.status in ('issued','pending'))
    or (select count(*) from locker_private.invitations i where i.locker_id=p_locker_id and i.created_at>v_now-interval '24 hours')>=20 then
    raise exception using errcode='22023',message='invite unavailable; revoke existing link or retry later';
  end if;
  -- Two independently generated cryptographic UUID v4 values: 244 random bits.
  -- The raw 64-hex token is returned once and never persisted or listed.
  v_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  insert into locker_private.invitations(locker_id,recipient_id,token_hash,created_at,expires_at)
    values(p_locker_id,p_recipient_id,sha256(convert_to(v_token,'UTF8')),v_now,v_now+interval '24 hours') returning id into v_id;
  return jsonb_build_object('id',v_id,'token',v_token,'expiresAt',v_now+interval '24 hours');
end;
$$;

create function public.locker_invite_list(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_result jsonb;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'recipientId',i.recipient_id,'status',
    case when i.status in ('issued','pending') and i.expires_at<=clock_timestamp() then 'expired' else i.status end,
    'expiresAt',i.expires_at) order by i.created_at desc),'[]'::jsonb) into v_result
  from (select id,recipient_id,status,expires_at,created_at from locker_private.invitations where locker_id=p_locker_id
    order by (status in ('issued','pending') and expires_at>clock_timestamp()) desc,created_at desc limit 100) i;
  return v_result;
end;
$$;

create function public.locker_invite_request(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_hash bytea; v_locker uuid; v_invite locker_private.invitations%rowtype;
begin
  -- Same generic denial for unknown, forwarded, expired or consumed tokens.
  if p_token is null or length(p_token)<>64 or p_token!~'^[0-9a-f]{64}$' then raise exception using errcode='42501',message='invite unavailable'; end if;
  v_hash:=sha256(convert_to(p_token,'UTF8'));
  select locker_id into v_locker from locker_private.invitations where token_hash=v_hash and recipient_id=v_uid;
  if not found then raise exception using errcode='42501',message='invite unavailable'; end if;
  -- All mutations serialize on the locker row before touching invitations/memberships.
  perform l.id from locker_private.lockers l where l.id=v_locker for update;
  if not found then raise exception using errcode='42501',message='invite unavailable'; end if;
  select * into v_invite from locker_private.invitations
    where locker_id=v_locker and token_hash=v_hash and recipient_id=v_uid for update;
  if not found or v_invite.status not in ('issued','pending') or v_invite.expires_at<=clock_timestamp()
    or exists(select 1 from locker_private.memberships m where m.locker_id=v_locker and m.user_id=v_uid) then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  update locker_private.invitations set status='pending' where id=v_invite.id;
  -- No locker identifier, owner identity, snapshot or membership is returned.
  return jsonb_build_object('status','pending');
end;
$$;

create function public.locker_invite_decide(p_locker_id uuid,p_invite_id uuid,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_invite locker_private.invitations%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  if p_decision is null or p_decision not in ('approve','reject') then raise exception using errcode='22023',message='invalid decision'; end if;
  select * into v_invite from locker_private.invitations where locker_id=p_locker_id and id=p_invite_id for update;
  if not found or v_invite.status<>'pending' or v_invite.expires_at<=clock_timestamp() then raise exception using errcode='42501',message='invite unavailable'; end if;
  if p_decision='approve' then
    insert into locker_private.memberships(locker_id,user_id) values(p_locker_id,v_invite.recipient_id);
    update locker_private.invitations set status='approved' where id=v_invite.id;
  else
    update locker_private.invitations set status='rejected' where id=v_invite.id;
  end if;
  return jsonb_build_object('status',case when p_decision='approve' then 'approved' else 'rejected' end);
end;
$$;

create function public.locker_invite_revoke(p_locker_id uuid,p_invite_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id();
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  update locker_private.invitations set status='revoked' where locker_id=p_locker_id and id=p_invite_id and status in ('issued','pending');
  if not found then raise exception using errcode='42501',message='invite unavailable'; end if;
  return jsonb_build_object('status','revoked');
end;
$$;

revoke all on function public.locker_invite_create(uuid,uuid),public.locker_invite_list(uuid),public.locker_invite_request(text),public.locker_invite_decide(uuid,uuid,text),public.locker_invite_revoke(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.locker_invite_create(uuid,uuid),public.locker_invite_list(uuid),public.locker_invite_request(text),public.locker_invite_decide(uuid,uuid,text),public.locker_invite_revoke(uuid,uuid) to authenticated;
commit;
