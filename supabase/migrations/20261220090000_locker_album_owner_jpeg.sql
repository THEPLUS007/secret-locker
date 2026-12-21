begin;

alter table locker_private.album_photos
  drop constraint album_photos_check,
  add constraint album_photos_payload_bounds
  check (case when status in ('pending','approved') then
    original is not null and preview is not null
    and octet_length(original) between 1 and 5000000
    and octet_length(preview) between 1 and 1048576
  else original is null and preview is null end);

-- An owner may add to a private album. Members still need an enabled album in
-- a shared snapshot. Owner requests are scoped to the locker and account;
-- member requests remain scoped to the current membership instance.
create function locker_private.album_uploader_period(p_locker_id uuid,p_user_id uuid)
returns uuid language sql stable set search_path = '' as $$
  select case when exists (
    select 1 from locker_private.lockers where id=p_locker_id and owner_id=p_user_id
  ) then p_locker_id else locker_private.album_member(p_locker_id,p_user_id) end;
$$;
revoke all on function locker_private.album_uploader_period(uuid,uuid) from public, anon, authenticated, service_role;

-- Keep the existing shared rolling window for both submitters and owners.
create or replace function public.locker_album_upload_scope(p_locker_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := locker_private.caller_id();
  v_period uuid;
  v_now timestamptz;
  v_attempts timestamptz[];
  v_retry_after integer;
begin
  if locker_private.album_uploader_period(p_locker_id,v_user) is null then
    raise exception using errcode='42501',message='album unavailable';
  end if;

  -- Serialize with other uploads, publishing and membership changes.
  perform 1 from locker_private.lockers where id=p_locker_id for update;
  v_period := locker_private.album_uploader_period(p_locker_id,v_user);
  if v_period is null then
    raise exception using errcode='42501',message='album unavailable';
  end if;

  v_now := clock_timestamp();
  select attempts into v_attempts
    from locker_private.album_upload_windows where locker_id=p_locker_id;
  select coalesce(array_agg(value order by value),array[]::timestamptz[])
    into v_attempts
    from unnest(v_attempts) as recent(value)
    where value > v_now - interval '60 seconds';

  if cardinality(v_attempts) >= 3 then
    v_retry_after := least(60,greatest(1,ceil(extract(epoch from
      (v_attempts[1] + interval '60 seconds' - v_now)))::integer));
    return jsonb_build_object('retryAfter',v_retry_after);
  end if;

  insert into locker_private.album_upload_windows(locker_id,attempts)
    values(p_locker_id,array_append(v_attempts,v_now))
    on conflict (locker_id) do update set attempts=excluded.attempts;

  return jsonb_build_object('admitted',true,'authorId',v_user,'periodId',v_period,'mediaVersion',2);
end;
$$;

create or replace function public.locker_album_store_verified(
  p_locker_id uuid,p_author_id uuid,p_period_id uuid,p_request_id uuid,p_original bytea,p_preview bytea
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_photo locker_private.album_photos%rowtype;
begin
  perform 1 from locker_private.lockers where id=p_locker_id for update;
  if not found or p_period_id is null or locker_private.album_uploader_period(p_locker_id,p_author_id) is distinct from p_period_id then
    raise exception using errcode='42501',message='album unavailable';
  end if;
  select * into v_photo from locker_private.album_photos where locker_id=p_locker_id
    and author_id=p_author_id and membership_instance_id=p_period_id and request_id=p_request_id;
  if found then return jsonb_build_object('id',v_photo.id,'status',v_photo.status); end if;
  if p_request_id is null or p_original is null or p_preview is null
    or octet_length(p_original) not between 1 and 5000000 or octet_length(p_preview) not between 1 and 1048576 then
    raise exception using errcode='22023',message='invalid verified photo';
  end if;
  if (select count(*) from locker_private.album_photos where locker_id=p_locker_id and status in ('pending','approved'))>=50 then
    raise exception using errcode='P0001',message='album full';
  end if;
  insert into locker_private.album_photos(locker_id,author_id,membership_instance_id,request_id,status,original,preview)
    values(p_locker_id,p_author_id,p_period_id,p_request_id,case when p_period_id=p_locker_id and exists (
      select 1 from locker_private.lockers where id=p_locker_id and owner_id=p_author_id
    ) then 'approved' else 'pending' end,p_original,p_preview)
    returning * into v_photo;
  return jsonb_build_object('id',v_photo.id,'status',v_photo.status);
end;
$$;

create or replace function public.locker_album_image(p_locker_id uuid,p_photo_id uuid,p_original boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_user uuid:=locker_private.caller_id(); v_bytes bytea;
begin
  select case when p_original then a.original else a.preview end into v_bytes
  from locker_private.album_photos a join locker_private.lockers l on l.id=a.locker_id
  where a.locker_id=p_locker_id and a.id=p_photo_id
    and ((l.owner_id=v_user and a.status in ('pending','approved'))
      or (p_original is false and a.status='approved' and locker_private.album_member(p_locker_id,v_user) is not null));
  if v_bytes is null then raise exception using errcode='42501',message='album photo unavailable'; end if;
  return jsonb_build_object(
    case when p_original and substring(v_bytes from 1 for 3)=decode('ffd8ff','hex') then 'jpeg' else 'png' end,
    replace(encode(v_bytes,'base64'),E'\n',''));
end;
$$;

commit;
