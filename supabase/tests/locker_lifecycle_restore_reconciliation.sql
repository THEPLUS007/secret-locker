-- Synthetic only: model a pre-deletion backup plus a newer external tombstone.
-- Reconciliation and purge are kept in one transaction; this is not backup-product integration.
begin;

create temporary table backup_locker as
select * from locker_private.lockers where false;
create temporary table backup_lifecycle as
select * from locker_private.locker_lifecycle where false;
create temporary table backup_draft as
select * from locker_private.drafts where false;
create temporary table backup_shared as
select * from locker_private.shared_snapshots where false;
create temporary table backup_photo as
select * from locker_private.album_photos where false;
create temporary table backup_receipt as
select * from locker_private.locker_deletion_receipts where false;
create temporary table external_tombstone (
  request_id uuid primary key,
  locker_id_hash text not null,
  owner_id_hash text not null,
  reason text not null,
  requested_at timestamptz not null,
  completed_at timestamptz not null,
  preserve_until timestamptz not null
);
create temporary table restore_clock (backup_at timestamptz not null);
insert into restore_clock values(clock_timestamp());

do $$
declare
  owner uuid := '63000000-0000-4000-8000-000000000001';
  locker uuid;
  delete_request uuid := '64000000-0000-4000-8000-000000000001';
begin
  insert into auth.users(id,aud,role) values(owner,'authenticated','authenticated')
    on conflict(id) do update set aud='authenticated',role='authenticated';
  perform set_config('request.jwt.claim.sub',owner::text,true);
  locker:=public.locker_create_with_retention(365);
  perform public.locker_save_draft(locker,
    '{"title":"backup content","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}'::jsonb,0);
  perform public.locker_publish(locker,1);
  insert into locker_private.album_photos(
    locker_id,author_id,membership_instance_id,request_id,status,original,preview,title)
  values(locker,owner,locker,gen_random_uuid(),'approved',decode('01','hex'),decode('02','hex'),'backup photo');

  insert into backup_locker select * from locker_private.lockers where id=locker;
  insert into backup_lifecycle select * from locker_private.locker_lifecycle where locker_id=locker;
  insert into backup_draft select * from locker_private.drafts where locker_id=locker;
  insert into backup_shared select * from locker_private.shared_snapshots where locker_id=locker;
  insert into backup_photo select * from locker_private.album_photos where locker_id=locker;
  insert into backup_receipt select * from locker_private.locker_deletion_receipts
    where locker_id_hash=md5(locker::text);

  perform public.locker_lifecycle_delete(locker,delete_request);
  insert into external_tombstone
  select id,locker_id_hash,owner_id_hash,reason,requested_at,completed_at,preserve_until
  from locker_private.locker_deletion_receipts where id=delete_request;

  -- Restore the backup snapshot, which predates the deletion and has no newer tombstone.
  delete from locker_private.locker_deletion_receipts where locker_id_hash=md5(locker::text);
  insert into locker_private.lockers select * from backup_locker;
  insert into locker_private.locker_lifecycle
  select * from backup_lifecycle
  on conflict(locker_id) do update set retention_days=excluded.retention_days,
    expires_at=excluded.expires_at,grace_ends_at=excluded.grace_ends_at,
    created_at=excluded.created_at,updated_at=excluded.updated_at;
  insert into locker_private.drafts select * from backup_draft;
  insert into locker_private.shared_snapshots select * from backup_shared;
  insert into locker_private.album_photos select * from backup_photo;
  insert into locker_private.locker_deletion_receipts select * from backup_receipt;

  -- Reapply only records newer than the backup before this transaction can commit.
  insert into locker_private.locker_deletion_receipts
  select request_id,locker_id_hash,owner_id_hash,reason,requested_at,completed_at,preserve_until
  from external_tombstone
  where completed_at>(select backup_at from restore_clock)
  on conflict(id) do nothing;
  delete from locker_private.lockers l
  using external_tombstone t
  where md5(l.id::text)=t.locker_id_hash
    and t.completed_at>(select backup_at from restore_clock);

  if exists(select 1 from locker_private.lockers where id=locker)
    or exists(select 1 from locker_private.shared_snapshots where locker_id=locker)
    or exists(select 1 from locker_private.album_photos where locker_id=locker)
    or not exists(select 1 from locker_private.locker_deletion_receipts where id=delete_request) then
    raise exception 'restore failed to reapply a newer deletion record before release';
  end if;
  raise notice 'PASS synthetic restore reapplies post-backup deletion tombstone before transaction release';
end $$;

rollback;
