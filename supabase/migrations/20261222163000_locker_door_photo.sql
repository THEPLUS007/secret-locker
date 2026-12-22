begin;

-- One logical slot per locker. Keep the private draft original and the previous
-- published crop separately, so replacing a draft cannot change the group view.
create table locker_private.door_photo_drafts (
  locker_id uuid primary key references locker_private.drafts(locker_id) on delete cascade,
  original bytea not null check (octet_length(original) between 1 and 5000000),
  crop_png bytea not null check (octet_length(crop_png) between 1 and 1048576)
);
create table locker_private.door_photo_snapshots (
  locker_id uuid primary key references locker_private.shared_snapshots(locker_id) on delete cascade,
  crop_png bytea not null check (octet_length(crop_png) between 1 and 1048576)
);
-- Receipts retain no image bytes, including after removal.
create table locker_private.door_photo_receipts (
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  request_id uuid not null,
  revision bigint not null check (revision > 0),
  primary key (locker_id,request_id)
);

alter table locker_private.door_photo_drafts enable row level security;
alter table locker_private.door_photo_snapshots enable row level security;
alter table locker_private.door_photo_receipts enable row level security;
revoke all on locker_private.door_photo_drafts,locker_private.door_photo_snapshots,
  locker_private.door_photo_receipts from public,anon,authenticated,service_role;

create function locker_private.door_slot_used(p_locker_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists(select 1 from locker_private.door_photo_drafts where locker_id=p_locker_id)
      or exists(select 1 from locker_private.door_photo_snapshots where locker_id=p_locker_id);
$$;

create function locker_private.check_album_door_capacity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- The existing trusted album store locks the same locker before inserting.
  perform 1 from locker_private.lockers where id=new.locker_id for update;
  if locker_private.door_slot_used(new.locker_id) and
    (select count(*) from locker_private.album_photos
     where locker_id=new.locker_id and status in ('pending','approved'))>=49 then
    raise exception using errcode='P0001',message='album full';
  end if;
  return new;
end;
$$;
create trigger album_door_capacity before insert on locker_private.album_photos
for each row when (new.status in ('pending','approved'))
execute function locker_private.check_album_door_capacity();

create function locker_private.snapshot_door_photo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_crop bytea;
begin
  select crop_png into v_crop from locker_private.door_photo_drafts where locker_id=new.locker_id;
  if found then
    insert into locker_private.door_photo_snapshots(locker_id,crop_png) values(new.locker_id,v_crop)
    on conflict(locker_id) do update set crop_png=excluded.crop_png;
  else
    delete from locker_private.door_photo_snapshots where locker_id=new.locker_id;
  end if;
  return new;
end;
$$;
create trigger share_door_photo after insert or update on locker_private.shared_snapshots
for each row execute function locker_private.snapshot_door_photo();

create function public.locker_door_photo_scope(p_locker_id uuid,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  if not exists(select 1 from locker_private.drafts
    where locker_id=p_locker_id and revision=p_expected_revision) then
    raise exception using errcode='40001',message='draft revision changed; reopen before saving';
  end if;
  return public.locker_album_upload_scope(p_locker_id);
end;
$$;

create function public.locker_door_photo_store(
  p_locker_id uuid,p_author_id uuid,p_request_id uuid,p_expected_revision bigint,
  p_original bytea,p_preview bytea
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_revision bigint;
begin
  perform locker_private.lock_owner(p_locker_id,p_author_id);
  select revision into v_revision from locker_private.door_photo_receipts
    where locker_id=p_locker_id and request_id=p_request_id;
  if found then return jsonb_build_object('revision',v_revision); end if;
  select revision into v_revision from locker_private.drafts where locker_id=p_locker_id;
  if not found or p_expected_revision is distinct from v_revision then
    raise exception using errcode='40001',message='draft revision changed; reopen before saving';
  end if;
  if p_request_id is null or p_original is null or p_preview is null
      or octet_length(p_original) not between 1 and 5000000
      or octet_length(p_preview) not between 1 and 1048576
      or substring(p_preview from 1 for 24) <> decode('89504e470d0a1a0a0000000d4948445200000180000001b0','hex') then
    raise exception using errcode='22023',message='invalid verified door photo';
  end if;
  if not locker_private.door_slot_used(p_locker_id) and
    (select count(*) from locker_private.album_photos
     where locker_id=p_locker_id and status in ('pending','approved'))>=50 then
    raise exception using errcode='P0001',message='album full';
  end if;
  insert into locker_private.door_photo_drafts(locker_id,original,crop_png)
    values(p_locker_id,p_original,p_preview)
    on conflict(locker_id) do update set original=excluded.original,crop_png=excluded.crop_png;
  update locker_private.drafts set revision=revision+1 where locker_id=p_locker_id returning revision into v_revision;
  insert into locker_private.door_photo_receipts values(p_locker_id,p_request_id,v_revision);
  return jsonb_build_object('revision',v_revision);
end;
$$;

-- Retry before rate admission only if the exact successful request has a receipt.
create function public.locker_door_photo_receipt(p_locker_id uuid,p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_revision bigint;
begin
  if not exists(select 1 from locker_private.lockers
    where id=p_locker_id and owner_id=locker_private.caller_id()) then
    raise exception using errcode='42501',message='locker unavailable';
  end if;
  select revision into v_revision from locker_private.door_photo_receipts
    where locker_id=p_locker_id and request_id=p_request_id;
  if not found then return null; end if;
  return jsonb_build_object('revision',v_revision);
end;
$$;

create function public.locker_door_photo_remove(p_locker_id uuid,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_revision bigint;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  select revision into v_revision from locker_private.drafts where locker_id=p_locker_id;
  if not found or p_expected_revision is distinct from v_revision then
    raise exception using errcode='40001',message='draft revision changed; reopen before saving';
  end if;
  delete from locker_private.door_photo_drafts where locker_id=p_locker_id;
  if found then
    update locker_private.drafts set revision=revision+1 where locker_id=p_locker_id returning revision into v_revision;
  end if;
  return jsonb_build_object('revision',v_revision);
end;
$$;

create function public.locker_door_photo_read(p_locker_id uuid,p_expected_revision bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_user uuid:=locker_private.caller_id(); v_revision bigint; v_crop bytea;
begin
  select coalesce(d.revision,0), photo.crop_png into v_revision,v_crop from locker_private.lockers l
    left join locker_private.drafts d on d.locker_id=l.id
    left join locker_private.door_photo_drafts photo on photo.locker_id=l.id
    where l.id=p_locker_id and l.owner_id=v_user;
  if not found then
    select s.revision,photo.crop_png into v_revision,v_crop from locker_private.shared_snapshots s
      join locker_private.memberships m on m.locker_id=s.locker_id and m.user_id=v_user
      left join locker_private.door_photo_snapshots photo on photo.locker_id=s.locker_id
      where s.locker_id=p_locker_id;
    if not found then raise exception using errcode='42501',message='locker unavailable'; end if;
  end if;
  if p_expected_revision is distinct from v_revision then
    raise exception using errcode='40001',message='photo revision changed; reopen before viewing';
  end if;
  return jsonb_build_object('revision',v_revision,'png',replace(encode(v_crop,'base64'),E'\n',''));
end;
$$;

revoke all on function locker_private.door_slot_used(uuid),locker_private.check_album_door_capacity(),
  locker_private.snapshot_door_photo(),public.locker_door_photo_scope(uuid,bigint),
  public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea),
  public.locker_door_photo_receipt(uuid,uuid),public.locker_door_photo_remove(uuid,bigint),
  public.locker_door_photo_read(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.locker_door_photo_scope(uuid,bigint),
  public.locker_door_photo_receipt(uuid,uuid),public.locker_door_photo_remove(uuid,bigint),
  public.locker_door_photo_read(uuid,bigint) to authenticated;
grant execute on function public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea) to service_role;

commit;
