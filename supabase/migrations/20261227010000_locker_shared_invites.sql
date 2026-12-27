-- Existing targeted invitations remain usable until their original expiry.
begin;

create table locker_private.shared_invite_links (
  id uuid primary key default gen_random_uuid(),
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash)=32),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at=created_at+interval '24 hours'),
  revoked_at timestamptz,
  unique (id,locker_id)
);
create unique index shared_invite_one_open on locker_private.shared_invite_links(locker_id)
  where revoked_at is null;
create index shared_invite_link_budget on locker_private.shared_invite_links(locker_id,created_at desc);

create table locker_private.shared_invite_requests (
  id uuid primary key default gen_random_uuid(),
  locker_id uuid not null,
  link_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (
    char_length(display_name) between 1 and 24
    and display_name !~ '[[:cntrl:]<>]'
    and display_name !~ U&'[\0080-\009F\00AD\061C\180E\200B-\200F\2028-\202E\2060-\206F\FEFF]'
    and display_name !~ (U&'^[' || U&'\0009-\000D\0020\00A0\1680\2000-\200A\202F\205F\3000' || ']|['
      || U&'\0009-\000D\0020\00A0\1680\2000-\200A\202F\205F\3000' || ']$')
  ),
  code text not null unique default left(replace(gen_random_uuid()::text,'-',''),10)
    check (code ~ '^[a-f0-9]{10}$'),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at=created_at+interval '24 hours'),
  status text not null default 'pending' check (status in ('pending','approved','rejected','revoked','expired')),
  ended_at timestamptz,
  check (
    (status='pending' and ended_at is null)
    or (status='expired' and ended_at is not null and ended_at=expires_at)
    or (status in ('approved','rejected','revoked') and ended_at is not null
        and ended_at>=created_at and ended_at<expires_at)
  ),
  foreign key (link_id,locker_id) references locker_private.shared_invite_links(id,locker_id) on delete cascade
);
create unique index shared_invite_one_pending on locker_private.shared_invite_requests(locker_id,user_id)
  where status='pending';
create index shared_invite_request_budget on locker_private.shared_invite_requests(locker_id,created_at desc,id desc);
create index shared_invite_account_budget on locker_private.shared_invite_requests(locker_id,user_id,created_at desc);
-- Unresolved applications end at their own expiry even if no later request updates the row.
create index shared_invite_request_retention on locker_private.shared_invite_requests
  ((coalesce(ended_at,expires_at)));
create index shared_invite_requests_link on locker_private.shared_invite_requests(link_id);
alter table locker_private.shared_invite_links enable row level security;
alter table locker_private.shared_invite_requests enable row level security;
revoke all on locker_private.shared_invite_links,locker_private.shared_invite_requests from public,anon,authenticated,service_role;

create function public.locker_invite_link_create(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_now timestamptz; v_token text; v_id uuid;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  perform locker_private.require_lifecycle_write(p_locker_id);
  v_now:=clock_timestamp();
  update locker_private.shared_invite_links set revoked_at=v_now
    where locker_id=p_locker_id and revoked_at is null and expires_at<=v_now;
  if exists(select 1 from locker_private.shared_invite_links where locker_id=p_locker_id and revoked_at is null)
    or (select count(*) from locker_private.shared_invite_links where locker_id=p_locker_id and created_at>v_now-interval '24 hours')>=5 then
    raise exception using errcode='22023',message='invite link unavailable';
  end if;
  v_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  insert into locker_private.shared_invite_links(locker_id,token_hash,created_at,expires_at)
    values(p_locker_id,sha256(convert_to(v_token,'UTF8')),v_now,v_now+interval '24 hours') returning id into v_id;
  return jsonb_build_object('id',v_id,'token',v_token,'expiresAt',v_now+interval '24 hours');
end;
$$;

create function public.locker_invite_link_revoke(p_locker_id uuid,p_link_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_now timestamptz;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  v_now:=clock_timestamp();
  update locker_private.shared_invite_links set revoked_at=v_now
    where locker_id=p_locker_id and id=p_link_id and revoked_at is null and expires_at>v_now;
  if not found then raise exception using errcode='42501',message='invite unavailable'; end if;
  update locker_private.shared_invite_requests set status='revoked',ended_at=v_now
    where locker_id=p_locker_id and link_id=p_link_id and status='pending' and expires_at>v_now;
  return jsonb_build_object('status','revoked');
end;
$$;

create function public.locker_invite_apply(p_token text,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner uuid; v_hash bytea;
  v_link locker_private.shared_invite_links%rowtype; v_now timestamptz; v_code text;
begin
  if p_token is null or length(p_token)<>64 or p_token!~'^[0-9a-f]{64}$' then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  if p_name is null or char_length(p_name) not between 1 and 24
    or p_name~'[[:cntrl:]<>]'
    or p_name~U&'[\0080-\009F\00AD\061C\180E\200B-\200F\2028-\202E\2060-\206F\FEFF]'
    or p_name~(U&'^[' || U&'\0009-\000D\0020\00A0\1680\2000-\200A\202F\205F\3000' || ']|['
      || U&'\0009-\000D\0020\00A0\1680\2000-\200A\202F\205F\3000' || ']$') then
    raise exception using errcode='22023',message='invalid display name';
  end if;
  v_hash:=sha256(convert_to(p_token,'UTF8'));
  select * into v_link from locker_private.shared_invite_links where token_hash=v_hash;
  if not found then
    perform public.locker_invite_request(p_token);
    return jsonb_build_object('status','pending','code',null);
  end if;
  -- Serialize against issuance, revocation, admission, approval and removal.
  select owner_id into v_owner from locker_private.lockers where id=v_link.locker_id for update;
  if not found or v_owner=v_uid then raise exception using errcode='42501',message='invite unavailable'; end if;
  perform locker_private.require_lifecycle_write(v_link.locker_id);
  v_now:=clock_timestamp();
  select * into v_link from locker_private.shared_invite_links where token_hash=v_hash;
  if not found or v_link.revoked_at is not null or v_link.expires_at<=v_now
    or exists(select 1 from locker_private.memberships where locker_id=v_link.locker_id and user_id=v_uid)
    or exists(select 1 from locker_private.shared_invite_requests
      where locker_id=v_link.locker_id and link_id=v_link.id and user_id=v_uid and status in ('rejected','revoked')) then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  select code into v_code from locker_private.shared_invite_requests
    where locker_id=v_link.locker_id and user_id=v_uid and status='pending' and expires_at>v_now;
  if found then return jsonb_build_object('status','pending','code',v_code); end if;
  if exists(select 1 from locker_private.invitations
      where locker_id=v_link.locker_id and recipient_id=v_uid and status='pending' and expires_at>v_now)
    or (select count(*) from locker_private.memberships where locker_id=v_link.locker_id)>=40
    or (select count(*) from locker_private.shared_invite_requests
        where locker_id=v_link.locker_id and status='pending' and expires_at>v_now)>=40
    or (select count(*) from locker_private.shared_invite_requests
        where locker_id=v_link.locker_id and created_at>v_now-interval '24 hours')>=60
    or (select count(*) from locker_private.shared_invite_requests
        where locker_id=v_link.locker_id and user_id=v_uid and created_at>v_now-interval '24 hours')>=3 then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  update locker_private.shared_invite_requests set status='expired',ended_at=expires_at
    where locker_id=v_link.locker_id and user_id=v_uid and status='pending' and expires_at<=v_now;
  insert into locker_private.shared_invite_requests(locker_id,link_id,user_id,display_name,created_at,expires_at)
    values(v_link.locker_id,v_link.id,v_uid,p_name,v_now,v_now+interval '24 hours') returning code into v_code;
  return jsonb_build_object('status','pending','code',v_code);
end;
$$;

-- The existing request RPC already takes the same locker lock.
create function locker_private.invite_legacy_pending_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.status='pending' and exists(select 1 from locker_private.shared_invite_requests r
    where r.locker_id=new.locker_id and r.user_id=new.recipient_id and r.status='pending'
      and r.expires_at>clock_timestamp()) then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  return new;
end;
$$;
create trigger invite_legacy_pending_guard before update of status on locker_private.invitations
  for each row execute function locker_private.invite_legacy_pending_guard();
revoke all on function locker_private.invite_legacy_pending_guard() from public,anon,authenticated,service_role;

create function public.locker_invite_application_decide(p_locker_id uuid,p_invite_id uuid,p_decision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_application locker_private.shared_invite_requests%rowtype; v_status text; v_now timestamptz;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  if p_decision is null or p_decision not in ('approve','reject','revoke') then
    raise exception using errcode='22023',message='invalid decision';
  end if;
  select * into v_application from locker_private.shared_invite_requests
    where locker_id=p_locker_id and id=p_invite_id for update;
  if not found then
    if p_decision='revoke' then return public.locker_invite_revoke(p_locker_id,p_invite_id); end if;
    return public.locker_invite_decide(p_locker_id,p_invite_id,p_decision);
  end if;
  if p_decision<>'revoke' then perform locker_private.require_lifecycle_write(p_locker_id); end if;
  v_now:=clock_timestamp();
  if v_application.status<>'pending' or v_application.expires_at<=v_now then
    raise exception using errcode='42501',message='invite unavailable';
  end if;
  if p_decision='approve' then
    if (select count(*) from locker_private.memberships where locker_id=p_locker_id)>=40
      or exists(select 1 from locker_private.memberships where locker_id=p_locker_id and user_id=v_application.user_id) then
      raise exception using errcode='42501',message='invite unavailable';
    end if;
    insert into locker_private.memberships(locker_id,user_id,display_name)
      values(p_locker_id,v_application.user_id,v_application.display_name);
  end if;
  v_status:=case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'revoked' end;
  update locker_private.shared_invite_requests set status=v_status,ended_at=v_now where id=v_application.id;
  return jsonb_build_object('status',v_status);
end;
$$;

create function public.locker_invite_queue(
  p_locker_id uuid,p_history boolean,p_before uuid,p_search text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_now timestamptz; v_link jsonb; v_rows jsonb; v_next uuid; v_limit integer;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  if p_history is null or (not p_history and (p_before is not null or p_search is not null))
    or (p_search is not null and p_search !~ '^([0-9a-f]{8}|[0-9a-f]{10})$') then
    raise exception using errcode='22023',message='invalid invite history filter';
  end if;
  v_now:=clock_timestamp();
  v_limit:=case when p_history then 20 else 60 end;
  select jsonb_build_object('id',id,'expiresAt',expires_at) into v_link from locker_private.shared_invite_links
    where locker_id=p_locker_id and revoked_at is null and expires_at>v_now;
  with all_requests as (
    select id,display_name,code,created_at,expires_at,status,false as legacy
      from locker_private.shared_invite_requests where locker_id=p_locker_id
        and coalesce(ended_at,expires_at)>v_now-interval '720 hours'
    union all
    select id,null,right(recipient_id::text,8),created_at,expires_at,status,true
      from locker_private.invitations where locker_id=p_locker_id
  ), matching as (
    select * from all_requests a
    where p_history<>(a.status in ('issued','pending') and a.expires_at>v_now)
      and (p_search is null or a.code=p_search)
  ), page as (
    select * from matching a
    where p_before is null or (a.created_at,a.id)<(select created_at,id from matching where id=p_before)
    order by created_at desc,id desc limit v_limit+1
  ), numbered as (
    select *,row_number() over(order by created_at desc,id desc) as n from page
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',display_name,'code',code,
    'requestedAt',case when legacy then null else created_at end,'expiresAt',expires_at,
    'legacy',legacy,'status',case when status in ('issued','pending') and expires_at<=v_now then 'expired' else status end
    ) order by created_at desc,id desc) filter(where n<=v_limit),'[]'::jsonb),
    case when count(*)>v_limit then (array_agg(id order by n))[v_limit] end
  into v_rows,v_next from numbered;
  return jsonb_build_object('link',v_link,'rows',v_rows,'next',v_next);
end;
$$;

-- Invoker rights only. Run manually from the database administration session.
create function locker_private.shared_invite_retention(p_delete boolean DEFAULT false)
returns bigint language plpgsql security invoker set search_path='' as $$
declare
  v_cutoff timestamptz:=statement_timestamp()-interval '720 hours';
  v_count bigint;
begin
  if p_delete is true then
    delete from locker_private.shared_invite_requests where coalesce(ended_at,expires_at)<=v_cutoff;
    get diagnostics v_count=row_count;
  else
    select count(*) into v_count from locker_private.shared_invite_requests
      where coalesce(ended_at,expires_at)<=v_cutoff;
  end if;
  return v_count;
end;
$$;
revoke all on function locker_private.shared_invite_retention(boolean) from public,anon,authenticated,service_role;

-- Retire issuance only. Keep legacy request/decision/revoke access during the drain.
revoke execute on function public.locker_invite_create(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.locker_invite_link_create(uuid),public.locker_invite_link_revoke(uuid,uuid),
  public.locker_invite_apply(text,text),public.locker_invite_application_decide(uuid,uuid,text),
  public.locker_invite_queue(uuid,boolean,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.locker_invite_link_create(uuid),public.locker_invite_link_revoke(uuid,uuid),
  public.locker_invite_apply(text,text),public.locker_invite_application_decide(uuid,uuid,text),
  public.locker_invite_queue(uuid,boolean,uuid,text) to authenticated;
commit;
