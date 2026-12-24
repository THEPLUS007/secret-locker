begin;

alter table locker_private.lockers add column if not exists deleted_at timestamptz;

create table locker_private.locker_lifecycle (
  locker_id uuid primary key references locker_private.lockers(id) on delete cascade,
  retention_days integer not null default 365 check (retention_days in (30,90,180,365)),
  expires_at timestamptz not null,
  grace_ends_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

alter table locker_private.locker_lifecycle enable row level security;
revoke all on locker_private.locker_lifecycle from public,anon,authenticated,service_role;

insert into locker_private.locker_lifecycle(locker_id,retention_days,expires_at,grace_ends_at)
select l.id,365,clock_timestamp()+interval '365 days',clock_timestamp()+interval '395 days'
from locker_private.lockers l
on conflict(locker_id) do nothing;

create function locker_private.initialize_lifecycle()
returns trigger language plpgsql set search_path='' as $$
declare v_now timestamptz:=clock_timestamp();
begin
  insert into locker_private.locker_lifecycle(locker_id,retention_days,expires_at,grace_ends_at)
  values(new.id,365,v_now+interval '365 days',v_now+interval '395 days')
  on conflict(locker_id) do nothing;
  return new;
end;
$$;
create trigger initialize_locker_lifecycle after insert on locker_private.lockers
for each row execute function locker_private.initialize_lifecycle();

create table locker_private.locker_deletion_receipts (
  id uuid primary key,
  locker_id_hash text not null,
  owner_id_hash text not null,
  reason text not null check(reason in ('owner_delete','expired_purge','account_request')),
  requested_at timestamptz not null,
  completed_at timestamptz not null,
  preserve_until timestamptz not null,
  unique(id)
);

alter table locker_private.locker_deletion_receipts enable row level security;
revoke all on locker_private.locker_deletion_receipts from public,anon,authenticated,service_role;

create or replace function locker_private.lifecycle_state(p_locker_id uuid)
returns text language sql stable set search_path='' as $$
  select case
    when l.deleted_at is not null then 'deleted'
    when lc is null then 'active'
    when clock_timestamp()<lc.expires_at then 'active'
    when clock_timestamp()<lc.grace_ends_at then 'read_only'
    else 'expired'
  end
  from locker_private.lockers l
  left join locker_private.locker_lifecycle lc on lc.locker_id=l.id
  where l.id=p_locker_id;
$$;

create or replace function locker_private.require_lifecycle_read(p_locker_id uuid)
returns void language plpgsql stable set search_path='' as $$
declare v_state text;
begin
  v_state:=locker_private.lifecycle_state(p_locker_id);
  if v_state='deleted' or v_state='expired' then
    raise exception using errcode='42501',message='locker unavailable';
  end if;
end;
$$;

create function locker_private.require_lifecycle_read_access(p_locker_id uuid)
returns void language plpgsql stable set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id();
begin
  if exists(
    select 1 from locker_private.lockers l
    where l.id=p_locker_id and (l.owner_id=v_uid or exists(
      select 1 from locker_private.memberships m
      where m.locker_id=l.id and m.user_id=v_uid))
  ) then
    perform locker_private.require_lifecycle_read(p_locker_id);
  end if;
end;
$$;

create or replace function locker_private.require_lifecycle_write(p_locker_id uuid)
returns void language plpgsql stable set search_path='' as $$
declare v_state text;
begin
  v_state:=locker_private.lifecycle_state(p_locker_id);
  if v_state='read_only' then
    raise exception using errcode='42501',message='locker is read only';
  end if;
  if v_state='expired' or v_state='deleted' then
    raise exception using errcode='42501',message='locker lifecycle unavailable';
  end if;
end;
$$;

create or replace function locker_private.require_lifecycle_control(p_locker_id uuid)
returns void language plpgsql stable set search_path='' as $$
declare v_state text;
begin
  v_state:=locker_private.lifecycle_state(p_locker_id);
  if v_state='expired' or v_state='deleted' then
    raise exception using errcode='42501',message='locker lifecycle unavailable';
  end if;
end;
$$;

create function locker_private.lifecycle_write_block()
returns trigger language plpgsql set search_path='' as $$
declare v_locker uuid; v_state text;
begin
  v_locker:=coalesce(old.locker_id,new.locker_id);
  v_state:=locker_private.lifecycle_state(v_locker);
  if v_state='deleted'
    or (v_state in ('expired','read_only') and tg_op <> 'DELETE'
      and coalesce(current_setting('locker.lifecycle_control',true),'') <> 'allow') then
    raise exception using errcode='42501',message='locker lifecycle write denied';
  end if;
  return coalesce(new,old);
end;
$$;

-- Existing private tables are protected by a single policy surface. This
-- cannot replace function-level authorization, but it catches direct or missed
-- writes, including Edge service-role storage writes.
do $$
declare relation record;
begin
  for relation in
    select c.relname
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='locker_private'
      and c.relkind='r'
      and c.relname not in ('lockers','locker_lifecycle','locker_deletion_receipts')
  loop
    execute format(
      'drop trigger if exists lifecycle_write_guard on locker_private.%I;',
      relation.relname);
    execute format(
      'create trigger lifecycle_write_guard before insert or update or delete on locker_private.%I for each row execute function locker_private.lifecycle_write_block()',
      relation.relname);
  end loop;
end $$;

create function public.locker_create_with_retention(p_retention_days integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_now timestamptz:=clock_timestamp();
begin
  if p_retention_days not in (30,90,180,365) then
    raise exception using errcode='22023',message='invalid locker retention';
  end if;
  v_id:=public.locker_create();
  update locker_private.locker_lifecycle
  set retention_days=p_retention_days,
      expires_at=v_now+(p_retention_days||' days')::interval,
      grace_ends_at=v_now+(p_retention_days||' days')::interval+interval '30 days',
      updated_at=v_now
  where locker_id=v_id;
  if not found then raise exception using errcode='42501',message='locker unavailable'; end if;
  return v_id;
end;
$$;
revoke all on function public.locker_create_with_retention(integer) from public,anon,authenticated,service_role;
grant execute on function public.locker_create_with_retention(integer) to authenticated;

create or replace function public.locker_lifecycle_status(p_locker_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_state text; v_row locker_private.locker_lifecycle%rowtype;
begin
  perform l.id from locker_private.lockers l
  left join locker_private.memberships m on m.locker_id=l.id and m.user_id=v_uid
  where l.id=p_locker_id and (l.owner_id=v_uid or m.user_id is not null);
  if not found then raise exception using errcode='42501',message='locker unavailable'; end if;
  select * into v_row from locker_private.locker_lifecycle where locker_id=p_locker_id;
  v_state:=locker_private.lifecycle_state(p_locker_id);
  perform locker_private.require_lifecycle_read(p_locker_id);
  return jsonb_build_object(
    'retentionDays',v_row.retention_days,
    'expiresAt',v_row.expires_at,
    'graceEndsAt',v_row.grace_ends_at,
    'state',v_state,
    'canExtend',exists(select 1 from locker_private.lockers where id=p_locker_id and owner_id=v_uid));
end;
$$;

create or replace function public.locker_list() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_result jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'role',
    case when l.owner_id=v_uid then 'owner' else 'member' end,
    'hasShared',s.locker_id is not null) order by l.id),'[]'::jsonb)
  into v_result
  from locker_private.lockers l
  left join locker_private.shared_snapshots s on s.locker_id=l.id
  left join locker_private.locker_lifecycle lc on lc.locker_id=l.id
  where (l.owner_id=v_uid or exists(
    select 1 from locker_private.memberships m where m.locker_id=l.id and m.user_id=v_uid))
    and (lc.locker_id is null or clock_timestamp()<lc.grace_ends_at);
  return v_result;
end;
$$;

create or replace function public.locker_read(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_result jsonb;
begin
  perform locker_private.require_lifecycle_read(p_locker_id);
  select jsonb_build_object('id',l.id,'role','owner','draft',d.config,
    'revision',coalesce(d.revision,0),'sharedRevision',s.revision,
    'members',coalesce((select jsonb_agg(m.user_id order by m.user_id)
      from locker_private.memberships m where m.locker_id=l.id),'[]'::jsonb))
  into v_result
  from locker_private.lockers l
  left join locker_private.drafts d on d.locker_id=l.id
  left join locker_private.shared_snapshots s on s.locker_id=l.id
  where l.id=p_locker_id and l.owner_id=v_uid;
  if found then return v_result; end if;
  select jsonb_build_object('id',s.locker_id,'role','member','draft',s.config,'revision',s.revision)
  into v_result
  from locker_private.shared_snapshots s
  join locker_private.memberships m on m.locker_id=s.locker_id
  where s.locker_id=p_locker_id and m.user_id=v_uid;
  if not found then raise exception using errcode='42501',message='locker unavailable'; end if;
  return v_result;
end;
$$;

create or replace function public.locker_lifecycle_set(
  p_locker_id uuid,p_retention_days integer,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_now timestamptz:=clock_timestamp(); v_row locker_private.locker_lifecycle%rowtype;
begin
  if p_request_id is null or p_retention_days not in (30,90,180,365) then
    raise exception using errcode='22023',message='invalid lifecycle request';
  end if;
  perform locker_private.lock_owner(p_locker_id,v_uid);
  perform locker_private.require_lifecycle_write(p_locker_id);
  insert into locker_private.locker_lifecycle(locker_id,retention_days,expires_at,grace_ends_at)
  values(p_locker_id,p_retention_days,v_now+(p_retention_days||' days')::interval,
    v_now+(p_retention_days||' days')::interval+interval '30 days')
  on conflict(locker_id) do update set
    retention_days=excluded.retention_days,
    expires_at=excluded.expires_at,
    grace_ends_at=excluded.grace_ends_at,
    updated_at=v_now;
  select * into v_row from locker_private.locker_lifecycle where locker_id=p_locker_id;
  return jsonb_build_object('retentionDays',v_row.retention_days,'expiresAt',v_row.expires_at,
    'graceEndsAt',v_row.grace_ends_at,'state','active');
end;
$$;

create or replace function public.locker_lifecycle_extend(p_locker_id uuid,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_now timestamptz:=clock_timestamp(); v_row locker_private.locker_lifecycle%rowtype;
begin
  if p_request_id is null then raise exception using errcode='22023',message='invalid lifecycle request'; end if;
  perform locker_private.lock_owner(p_locker_id,v_uid);
  perform locker_private.require_lifecycle_control(p_locker_id);
  select * into v_row from locker_private.locker_lifecycle where locker_id=p_locker_id for update;
  if not found then raise exception using errcode='42501',message='locker lifecycle unavailable'; end if;
  update locker_private.locker_lifecycle
  set expires_at=greatest(v_row.expires_at,v_now)+(v_row.retention_days||' days')::interval,
      grace_ends_at=greatest(v_row.expires_at,v_now)+(v_row.retention_days||' days')::interval+interval '30 days',
      updated_at=v_now
  where locker_id=p_locker_id
  returning * into v_row;
  return jsonb_build_object('retentionDays',v_row.retention_days,'expiresAt',v_row.expires_at,
    'graceEndsAt',v_row.grace_ends_at,'state',locker_private.lifecycle_state(p_locker_id));
end;
$$;

create or replace function public.locker_lifecycle_delete(p_locker_id uuid,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner uuid; v_now timestamptz:=clock_timestamp(); v_existing locker_private.locker_deletion_receipts%rowtype; v_control text;
begin
  if p_request_id is null then raise exception using errcode='22023',message='invalid lifecycle request'; end if;
  select * into v_existing from locker_private.locker_deletion_receipts where id=p_request_id;
  if found then
    if v_existing.locker_id_hash<>md5(p_locker_id::text)
      or v_existing.owner_id_hash<>md5(v_uid::text) then
      raise exception using errcode='42501',message='deletion receipt unavailable';
    end if;
    return jsonb_build_object('deleted',true,'requestId',p_request_id,'idempotent',true);
  end if;

  select owner_id into v_owner from locker_private.lockers where id=p_locker_id for update;
  if not found then
    select * into v_existing from locker_private.locker_deletion_receipts where id=p_request_id;
    if found and v_existing.locker_id_hash=md5(p_locker_id::text)
      and v_existing.owner_id_hash=md5(v_uid::text) then
      return jsonb_build_object('deleted',true,'requestId',p_request_id,'idempotent',true);
    end if;
    raise exception using errcode='42501',message='locker unavailable';
  end if;
  if v_owner<>v_uid then raise exception using errcode='42501',message='locker unavailable'; end if;

  insert into locker_private.locker_deletion_receipts(
    id,locker_id_hash,owner_id_hash,reason,requested_at,completed_at,preserve_until)
  values(p_request_id,md5(p_locker_id::text),md5(v_uid::text),'owner_delete',v_now,v_now,
    v_now+interval '365 days');

  v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
  perform set_config('locker.lifecycle_control','allow',true);
  delete from locker_private.lockers where id=p_locker_id and owner_id=v_uid;
  if not found then raise exception using errcode='42501',message='locker unavailable'; end if;
  perform set_config('locker.lifecycle_control',v_control,true);
  return jsonb_build_object('deleted',true,'requestId',p_request_id,'idempotent',false);
end;
$$;

revoke all on function public.locker_lifecycle_status(uuid),
  public.locker_lifecycle_set(uuid,integer,uuid),
  public.locker_lifecycle_extend(uuid,uuid),
  public.locker_lifecycle_delete(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.locker_lifecycle_status(uuid),
  public.locker_lifecycle_set(uuid,integer,uuid),
  public.locker_lifecycle_extend(uuid,uuid),
  public.locker_lifecycle_delete(uuid,uuid)
  to authenticated;

-- Existing owner controls remain available in read-only grace:
-- invitation revoke and diary unpublish use updates/deletes, and album owner
-- deletion uses an update. Mark these server-defined control operations once.
create or replace function public.locker_invite_revoke(p_locker_id uuid,p_invite_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_control text;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  if locker_private.lifecycle_state(p_locker_id) in ('active','read_only','expired') then
    v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
    perform set_config('locker.lifecycle_control','allow',true);
  end if;
  update locker_private.invitations set status='revoked'
    where locker_id=p_locker_id and id=p_invite_id and status in ('issued','pending');
  if not found then raise exception using errcode='42501',message='invite unavailable'; end if;
  if v_control is not null then perform set_config('locker.lifecycle_control',v_control,true); end if;
  return jsonb_build_object('status','revoked');
end;
$$;

create or replace function public.locker_diary_unpublish(p_locker_id uuid,p_expected_version bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_version bigint; v_state text; v_control text;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  v_state:=locker_private.lifecycle_state(p_locker_id);
  if v_state in ('active','read_only','expired') then
    v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
    perform set_config('locker.lifecycle_control','allow',true);
  end if;
  select version into v_version from locker_private.diary_drafts where locker_id=p_locker_id;
  if not found or p_expected_version is distinct from v_version then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  delete from locker_private.diary_publications where locker_id=p_locker_id;
  if found then
    update locker_private.diary_drafts set version=version+1 where locker_id=p_locker_id;
  end if;
  if v_control is not null then perform set_config('locker.lifecycle_control',v_control,true); end if;
  if v_state='expired' then return jsonb_build_object('unpublished',true); end if;
  return public.locker_diary_read_draft(p_locker_id);
end;
$$;

create or replace function public.locker_album_decide(p_locker_id uuid,p_photo_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=locker_private.caller_id(); v_photo locker_private.album_photos%rowtype; v_next text; v_control text;
begin
  perform locker_private.lock_owner(p_locker_id,v_user);
  if p_decision='delete'
    and locker_private.lifecycle_state(p_locker_id) in ('active','read_only','expired') then
    v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
    perform set_config('locker.lifecycle_control','allow',true);
  end if;
  select * into v_photo from locker_private.album_photos where locker_id=p_locker_id and id=p_photo_id;
  if not found then raise exception using errcode='42501',message='album photo unavailable'; end if;
  v_next:=case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' when 'delete' then 'deleted' end;
  if v_next is null then raise exception using errcode='22023',message='invalid album decision'; end if;
  if v_photo.status=v_next then return jsonb_build_object('id',v_photo.id,'status',v_next); end if;
  if (v_next in ('approved','rejected') and v_photo.status<>'pending')
    or (v_next='deleted' and v_photo.status<>'approved')
    or (v_next='approved' and locker_private.album_member(p_locker_id,v_photo.author_id) is distinct from v_photo.membership_instance_id) then
    raise exception using errcode='42501',message='album photo unavailable';
  end if;
  update locker_private.album_photos
  set status=v_next,original=case when v_next='approved' then original end,
    preview=case when v_next='approved' then preview end
  where locker_id=p_locker_id and id=p_photo_id;
  if v_control is not null then perform set_config('locker.lifecycle_control',v_control,true); end if;
  return jsonb_build_object('id',v_photo.id,'status',v_next);
end;
$$;

revoke all on function public.locker_invite_revoke(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.locker_invite_revoke(uuid,uuid) to authenticated;

alter function public.locker_invite_create(uuid,uuid) set schema locker_private;
alter function locker_private.locker_invite_create(uuid,uuid) rename to lifecycle_unchecked_invite_create;
revoke all on function locker_private.lifecycle_unchecked_invite_create(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_invite_create(p_locker_id uuid,p_recipient_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  perform locker_private.require_lifecycle_write(p_locker_id);
  return locker_private.lifecycle_unchecked_invite_create(p_locker_id,p_recipient_id);
end;
$$;
revoke all on function public.locker_invite_create(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.locker_invite_create(uuid,uuid) to authenticated;

create or replace function public.locker_album_upload_scope(p_locker_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=locker_private.caller_id(); v_period uuid; v_now timestamptz;
v_attempts timestamptz[]; v_retry_after integer;
begin
  if locker_private.album_uploader_period(p_locker_id,v_user) is null then
    raise exception using errcode='42501',message='album unavailable';
  end if;
  perform 1 from locker_private.lockers where id=p_locker_id for update;
  v_period:=locker_private.album_uploader_period(p_locker_id,v_user);
  if v_period is null then raise exception using errcode='42501',message='album unavailable'; end if;
  perform locker_private.require_lifecycle_write(p_locker_id);
  v_now:=clock_timestamp();
  select attempts into v_attempts from locker_private.album_upload_windows where locker_id=p_locker_id;
  select coalesce(array_agg(value order by value),array[]::timestamptz[]) into v_attempts
    from unnest(v_attempts) as recent(value) where value>v_now-interval '60 seconds';
  if cardinality(v_attempts)>=3 then
    v_retry_after:=least(60,greatest(1,ceil(extract(epoch from
      (v_attempts[1]+interval '60 seconds'-v_now)))::integer));
    return jsonb_build_object('retryAfter',v_retry_after);
  end if;
  insert into locker_private.album_upload_windows(locker_id,attempts)
    values(p_locker_id,array_append(v_attempts,v_now))
    on conflict(locker_id) do update set attempts=excluded.attempts;
  return jsonb_build_object('admitted',true,'authorId',v_user,'periodId',v_period,'mediaVersion',2);
end;
$$;

create or replace function public.locker_door_photo_scope(p_locker_id uuid,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  perform locker_private.require_lifecycle_write(p_locker_id);
  if not exists(select 1 from locker_private.drafts
    where locker_id=p_locker_id and revision=p_expected_revision) then
    raise exception using errcode='40001',message='draft revision changed; reopen before saving';
  end if;
  return public.locker_album_upload_scope(p_locker_id);
end;
$$;

alter function public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea) set schema locker_private;
alter function locker_private.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea) rename to lifecycle_unchecked_album_store_verified;
revoke all on function locker_private.lifecycle_unchecked_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea) from public,anon,authenticated,service_role;
create function public.locker_album_store_verified(p_locker_id uuid,p_author_id uuid,p_period_id uuid,p_request_id uuid,p_original bytea,p_preview bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_write(p_locker_id);
  return locker_private.lifecycle_unchecked_album_store_verified(p_locker_id,p_author_id,p_period_id,p_request_id,p_original,p_preview);
end;
$$;
grant execute on function public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea) to service_role;

alter function public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea) set schema locker_private;
alter function locker_private.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea) rename to lifecycle_unchecked_album_store_named;
revoke all on function locker_private.lifecycle_unchecked_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea) from public,anon,authenticated,service_role;
create function public.locker_album_store_named(p_locker_id uuid,p_author_id uuid,p_period_id uuid,p_request_id uuid,p_title text,p_original bytea,p_preview bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_write(p_locker_id);
  return locker_private.lifecycle_unchecked_album_store_named(p_locker_id,p_author_id,p_period_id,p_request_id,p_title,p_original,p_preview);
end;
$$;
grant execute on function public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea) to service_role;

alter function public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea) set schema locker_private;
alter function locker_private.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea) rename to lifecycle_unchecked_door_photo_store;
revoke all on function locker_private.lifecycle_unchecked_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea) from public,anon,authenticated,service_role;
create function public.locker_door_photo_store(p_locker_id uuid,p_author_id uuid,p_request_id uuid,p_expected_revision bigint,p_original bytea,p_preview bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_write(p_locker_id);
  return locker_private.lifecycle_unchecked_door_photo_store(p_locker_id,p_author_id,p_request_id,p_expected_revision,p_original,p_preview);
end;
$$;
grant execute on function public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea) to service_role;

create or replace function public.locker_remove_member(p_locker_id uuid,p_member_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_state text;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  delete from locker_private.memberships where locker_id=p_locker_id and user_id=p_member_id;
  if not found then raise exception using errcode='42501',message='member unavailable'; end if;
  v_state:=locker_private.lifecycle_state(p_locker_id);
  if v_state='expired' then return jsonb_build_object('removed',true); end if;
  return public.locker_read(p_locker_id);
end;
$$;

create or replace function public.locker_door_photo_remove(p_locker_id uuid,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_state text; v_revision bigint; v_control text;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  v_state:=locker_private.lifecycle_state(p_locker_id);
  if v_state in ('active','read_only','expired') then
    v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
    perform set_config('locker.lifecycle_control','allow',true);
  end if;
  select revision into v_revision from locker_private.drafts where locker_id=p_locker_id;
  if not found or p_expected_revision is distinct from v_revision then
    raise exception using errcode='40001',message='draft revision changed; reopen before saving';
  end if;
  delete from locker_private.door_photo_drafts where locker_id=p_locker_id;
  if found then
    update locker_private.drafts set revision=revision+1 where locker_id=p_locker_id returning revision into v_revision;
  end if;
  if v_control is not null then perform set_config('locker.lifecycle_control',v_control,true); end if;
  return jsonb_build_object('revision',v_revision);
end;
$$;

-- Keep the existing RPC implementations but put a shared lifecycle authorization
-- check in front of every locker-scoped data read.
alter function public.locker_read(uuid) set schema locker_private;
alter function locker_private.locker_read(uuid) rename to lifecycle_unchecked_locker_read;
revoke all on function locker_private.lifecycle_unchecked_locker_read(uuid) from public,anon,authenticated,service_role;
create function public.locker_read(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_locker_read(p_locker_id);
end;
$$;
grant execute on function public.locker_read(uuid) to authenticated;

alter function public.locker_common_letter_draft_list(uuid) set schema locker_private;
alter function locker_private.locker_common_letter_draft_list(uuid) rename to lifecycle_unchecked_common_letter_draft_list;
revoke all on function locker_private.lifecycle_unchecked_common_letter_draft_list(uuid) from public,anon,authenticated,service_role;
create function public.locker_common_letter_draft_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_common_letter_draft_list(p_locker_id);
end;
$$;
grant execute on function public.locker_common_letter_draft_list(uuid) to authenticated;

alter function public.locker_common_letter_draft_read(uuid,uuid) set schema locker_private;
alter function locker_private.locker_common_letter_draft_read(uuid,uuid) rename to lifecycle_unchecked_common_letter_draft_read;
revoke all on function locker_private.lifecycle_unchecked_common_letter_draft_read(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_common_letter_draft_read(p_locker_id uuid,p_letter_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_common_letter_draft_read(p_locker_id,p_letter_id);
end;
$$;
grant execute on function public.locker_common_letter_draft_read(uuid,uuid) to authenticated;

alter function public.locker_common_letter_list(uuid) set schema locker_private;
alter function locker_private.locker_common_letter_list(uuid) rename to lifecycle_unchecked_common_letter_list;
revoke all on function locker_private.lifecycle_unchecked_common_letter_list(uuid) from public,anon,authenticated,service_role;
create function public.locker_common_letter_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_common_letter_list(p_locker_id);
end;
$$;
grant execute on function public.locker_common_letter_list(uuid) to authenticated;

alter function public.locker_common_letter_read(uuid,uuid) set schema locker_private;
alter function locker_private.locker_common_letter_read(uuid,uuid) rename to lifecycle_unchecked_common_letter_read;
revoke all on function locker_private.lifecycle_unchecked_common_letter_read(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_common_letter_read(p_locker_id uuid,p_letter_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_common_letter_read(p_locker_id,p_letter_id);
end;
$$;
grant execute on function public.locker_common_letter_read(uuid,uuid) to authenticated;

alter function public.locker_personal_letter_draft_list(uuid) set schema locker_private;
alter function locker_private.locker_personal_letter_draft_list(uuid) rename to lifecycle_unchecked_personal_letter_draft_list;
revoke all on function locker_private.lifecycle_unchecked_personal_letter_draft_list(uuid) from public,anon,authenticated,service_role;
create function public.locker_personal_letter_draft_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_personal_letter_draft_list(p_locker_id);
end;
$$;
grant execute on function public.locker_personal_letter_draft_list(uuid) to authenticated;

alter function public.locker_personal_letter_draft_read(uuid,uuid) set schema locker_private;
alter function locker_private.locker_personal_letter_draft_read(uuid,uuid) rename to lifecycle_unchecked_personal_letter_draft_read;
revoke all on function locker_private.lifecycle_unchecked_personal_letter_draft_read(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_personal_letter_draft_read(p_locker_id uuid,p_letter_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_personal_letter_draft_read(p_locker_id,p_letter_id);
end;
$$;
grant execute on function public.locker_personal_letter_draft_read(uuid,uuid) to authenticated;

alter function public.locker_personal_letter_list(uuid) set schema locker_private;
alter function locker_private.locker_personal_letter_list(uuid) rename to lifecycle_unchecked_personal_letter_list;
revoke all on function locker_private.lifecycle_unchecked_personal_letter_list(uuid) from public,anon,authenticated,service_role;
create function public.locker_personal_letter_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_personal_letter_list(p_locker_id);
end;
$$;
grant execute on function public.locker_personal_letter_list(uuid) to authenticated;

alter function public.locker_personal_letter_read(uuid,uuid) set schema locker_private;
alter function locker_private.locker_personal_letter_read(uuid,uuid) rename to lifecycle_unchecked_personal_letter_read;
revoke all on function locker_private.lifecycle_unchecked_personal_letter_read(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_personal_letter_read(p_locker_id uuid,p_letter_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_personal_letter_read(p_locker_id,p_letter_id);
end;
$$;
grant execute on function public.locker_personal_letter_read(uuid,uuid) to authenticated;

alter function public.locker_diary_read_draft(uuid) set schema locker_private;
alter function locker_private.locker_diary_read_draft(uuid) rename to lifecycle_unchecked_diary_read_draft;
revoke all on function locker_private.lifecycle_unchecked_diary_read_draft(uuid) from public,anon,authenticated,service_role;
create function public.locker_diary_read_draft(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_diary_read_draft(p_locker_id);
end;
$$;
grant execute on function public.locker_diary_read_draft(uuid) to authenticated;

alter function public.locker_diary_read(uuid) set schema locker_private;
alter function locker_private.locker_diary_read(uuid) rename to lifecycle_unchecked_diary_read;
revoke all on function locker_private.lifecycle_unchecked_diary_read(uuid) from public,anon,authenticated,service_role;
create function public.locker_diary_read(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_diary_read(p_locker_id);
end;
$$;
grant execute on function public.locker_diary_read(uuid) to authenticated;

alter function public.locker_guestbook_list(uuid,timestamptz,uuid) set schema locker_private;
alter function locker_private.locker_guestbook_list(uuid,timestamptz,uuid) rename to lifecycle_unchecked_guestbook_list;
revoke all on function locker_private.lifecycle_unchecked_guestbook_list(uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
create function public.locker_guestbook_list(p_locker_id uuid,p_before_created_at timestamptz default null,p_before_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_guestbook_list(p_locker_id,p_before_created_at,p_before_id);
end;
$$;
grant execute on function public.locker_guestbook_list(uuid,timestamptz,uuid) to authenticated;

alter function public.locker_guestbook_list_v2(uuid,timestamptz,uuid) set schema locker_private;
alter function locker_private.locker_guestbook_list_v2(uuid,timestamptz,uuid) rename to lifecycle_unchecked_guestbook_list_v2;
revoke all on function locker_private.lifecycle_unchecked_guestbook_list_v2(uuid,timestamptz,uuid) from public,anon,authenticated,service_role;
create function public.locker_guestbook_list_v2(p_locker_id uuid,p_before_created_at timestamptz default null,p_before_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_guestbook_list_v2(p_locker_id,p_before_created_at,p_before_id);
end;
$$;
grant execute on function public.locker_guestbook_list_v2(uuid,timestamptz,uuid) to authenticated;

alter function public.locker_guestbook_read(uuid,uuid) set schema locker_private;
alter function locker_private.locker_guestbook_read(uuid,uuid) rename to lifecycle_unchecked_guestbook_read;
revoke all on function locker_private.lifecycle_unchecked_guestbook_read(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_guestbook_read(p_locker_id uuid,p_entry_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_guestbook_read(p_locker_id,p_entry_id);
end;
$$;
grant execute on function public.locker_guestbook_read(uuid,uuid) to authenticated;

alter function public.locker_album_list(uuid) set schema locker_private;
alter function locker_private.locker_album_list(uuid) rename to lifecycle_unchecked_album_list;
revoke all on function locker_private.lifecycle_unchecked_album_list(uuid) from public,anon,authenticated,service_role;
create function public.locker_album_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_album_list(p_locker_id);
end;
$$;
grant execute on function public.locker_album_list(uuid) to authenticated;

alter function public.locker_album_image(uuid,uuid,boolean) set schema locker_private;
alter function locker_private.locker_album_image(uuid,uuid,boolean) rename to lifecycle_unchecked_album_image;
revoke all on function locker_private.lifecycle_unchecked_album_image(uuid,uuid,boolean) from public,anon,authenticated,service_role;
create function public.locker_album_image(p_locker_id uuid,p_photo_id uuid,p_original boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_album_image(p_locker_id,p_photo_id,p_original);
end;
$$;
grant execute on function public.locker_album_image(uuid,uuid,boolean) to authenticated;

alter function public.locker_album_owner_shared(uuid) set schema locker_private;
alter function locker_private.locker_album_owner_shared(uuid) rename to lifecycle_unchecked_album_owner_shared;
revoke all on function locker_private.lifecycle_unchecked_album_owner_shared(uuid) from public,anon,authenticated,service_role;
create function public.locker_album_owner_shared(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_album_owner_shared(p_locker_id);
end;
$$;
grant execute on function public.locker_album_owner_shared(uuid) to authenticated;

alter function public.locker_album_named_list(uuid,boolean) set schema locker_private;
alter function locker_private.locker_album_named_list(uuid,boolean) rename to lifecycle_unchecked_album_named_list;
revoke all on function locker_private.lifecycle_unchecked_album_named_list(uuid,boolean) from public,anon,authenticated,service_role;
create function public.locker_album_named_list(p_locker_id uuid,p_shared_only boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_album_named_list(p_locker_id,p_shared_only);
end;
$$;
grant execute on function public.locker_album_named_list(uuid,boolean) to authenticated;

alter function public.locker_door_photo_read(uuid,bigint) set schema locker_private;
alter function locker_private.locker_door_photo_read(uuid,bigint) rename to lifecycle_unchecked_door_photo_read;
revoke all on function locker_private.lifecycle_unchecked_door_photo_read(uuid,bigint) from public,anon,authenticated,service_role;
create function public.locker_door_photo_read(p_locker_id uuid,p_expected_revision bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_door_photo_read(p_locker_id,p_expected_revision);
end;
$$;
grant execute on function public.locker_door_photo_read(uuid,bigint) to authenticated;

alter function public.locker_door_photo_receipt(uuid,uuid) set schema locker_private;
alter function locker_private.locker_door_photo_receipt(uuid,uuid) rename to lifecycle_unchecked_door_photo_receipt;
revoke all on function locker_private.lifecycle_unchecked_door_photo_receipt(uuid,uuid) from public,anon,authenticated,service_role;
create function public.locker_door_photo_receipt(p_locker_id uuid,p_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_door_photo_receipt(p_locker_id,p_request_id);
end;
$$;
grant execute on function public.locker_door_photo_receipt(uuid,uuid) to authenticated;

alter function public.locker_member_names(uuid) set schema locker_private;
alter function locker_private.locker_member_names(uuid) rename to lifecycle_unchecked_member_names;
revoke all on function locker_private.lifecycle_unchecked_member_names(uuid) from public,anon,authenticated,service_role;
create function public.locker_member_names(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_member_names(p_locker_id);
end;
$$;
grant execute on function public.locker_member_names(uuid) to authenticated;

alter function public.locker_invite_list(uuid) set schema locker_private;
alter function locker_private.locker_invite_list(uuid) rename to lifecycle_unchecked_invite_list;
revoke all on function locker_private.lifecycle_unchecked_invite_list(uuid) from public,anon,authenticated,service_role;
create function public.locker_invite_list(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_invite_list(p_locker_id);
end;
$$;
grant execute on function public.locker_invite_list(uuid) to authenticated;

alter function public.locker_invite_page(uuid,boolean,uuid,text) set schema locker_private;
alter function locker_private.locker_invite_page(uuid,boolean,uuid,text) rename to lifecycle_unchecked_invite_page;
revoke all on function locker_private.lifecycle_unchecked_invite_page(uuid,boolean,uuid,text) from public,anon,authenticated,service_role;
create function public.locker_invite_page(p_locker_id uuid,p_history boolean,p_before uuid default null,p_recipient_search text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  return locker_private.lifecycle_unchecked_invite_page(p_locker_id,p_history,p_before,p_recipient_search);
end;
$$;
grant execute on function public.locker_invite_page(uuid,boolean,uuid,text) to authenticated;

revoke all on function
  public.locker_read(uuid),
  public.locker_common_letter_draft_list(uuid),
  public.locker_common_letter_draft_read(uuid,uuid),
  public.locker_common_letter_list(uuid),
  public.locker_common_letter_read(uuid,uuid),
  public.locker_personal_letter_draft_list(uuid),
  public.locker_personal_letter_draft_read(uuid,uuid),
  public.locker_personal_letter_list(uuid),
  public.locker_personal_letter_read(uuid,uuid),
  public.locker_diary_read_draft(uuid),
  public.locker_diary_read(uuid),
  public.locker_guestbook_list(uuid,timestamptz,uuid),
  public.locker_guestbook_list_v2(uuid,timestamptz,uuid),
  public.locker_guestbook_read(uuid,uuid),
  public.locker_album_list(uuid),
  public.locker_album_image(uuid,uuid,boolean),
  public.locker_album_owner_shared(uuid),
  public.locker_album_named_list(uuid,boolean),
  public.locker_door_photo_read(uuid,bigint),
  public.locker_door_photo_receipt(uuid,uuid),
  public.locker_member_names(uuid),
  public.locker_invite_list(uuid),
  public.locker_invite_page(uuid,boolean,uuid,text),
  public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea),
  public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea),
  public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea)
  from public,anon,authenticated,service_role;
grant execute on function
  public.locker_read(uuid),
  public.locker_common_letter_draft_list(uuid),
  public.locker_common_letter_draft_read(uuid,uuid),
  public.locker_common_letter_list(uuid),
  public.locker_common_letter_read(uuid,uuid),
  public.locker_personal_letter_draft_list(uuid),
  public.locker_personal_letter_draft_read(uuid,uuid),
  public.locker_personal_letter_list(uuid),
  public.locker_personal_letter_read(uuid,uuid),
  public.locker_diary_read_draft(uuid),
  public.locker_diary_read(uuid),
  public.locker_guestbook_list(uuid,timestamptz,uuid),
  public.locker_guestbook_list_v2(uuid,timestamptz,uuid),
  public.locker_guestbook_read(uuid,uuid),
  public.locker_album_list(uuid),
  public.locker_album_image(uuid,uuid,boolean),
  public.locker_album_owner_shared(uuid),
  public.locker_album_named_list(uuid,boolean),
  public.locker_door_photo_read(uuid,bigint),
  public.locker_door_photo_receipt(uuid,uuid),
  public.locker_member_names(uuid),
  public.locker_invite_list(uuid),
  public.locker_invite_page(uuid,boolean,uuid,text)
  to authenticated;
grant execute on function
  public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea),
  public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea),
  public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea)
  to service_role;

alter function locker_private.lifecycle_state(uuid) volatile;
alter function locker_private.require_lifecycle_read(uuid) volatile;
alter function locker_private.require_lifecycle_read_access(uuid) volatile;
alter function locker_private.require_lifecycle_write(uuid) volatile;
alter function locker_private.require_lifecycle_control(uuid) volatile;
alter function public.locker_lifecycle_status(uuid) volatile;
alter function public.locker_read(uuid) volatile;
alter function public.locker_common_letter_draft_list(uuid) volatile;
alter function public.locker_common_letter_draft_read(uuid,uuid) volatile;
alter function public.locker_common_letter_list(uuid) volatile;
alter function public.locker_common_letter_read(uuid,uuid) volatile;
alter function public.locker_personal_letter_draft_list(uuid) volatile;
alter function public.locker_personal_letter_draft_read(uuid,uuid) volatile;
alter function public.locker_personal_letter_list(uuid) volatile;
alter function public.locker_personal_letter_read(uuid,uuid) volatile;
alter function public.locker_diary_read_draft(uuid) volatile;
alter function public.locker_diary_read(uuid) volatile;
alter function public.locker_guestbook_list(uuid,timestamptz,uuid) volatile;
alter function public.locker_guestbook_list_v2(uuid,timestamptz,uuid) volatile;
alter function public.locker_guestbook_read(uuid,uuid) volatile;
alter function public.locker_album_list(uuid) volatile;
alter function public.locker_album_image(uuid,uuid,boolean) volatile;
alter function public.locker_album_owner_shared(uuid) volatile;
alter function public.locker_album_named_list(uuid,boolean) volatile;
alter function public.locker_door_photo_read(uuid,bigint) volatile;
alter function public.locker_door_photo_receipt(uuid,uuid) volatile;
alter function public.locker_member_names(uuid) volatile;
alter function public.locker_invite_list(uuid) volatile;
alter function public.locker_invite_page(uuid,boolean,uuid,text) volatile;

commit;
