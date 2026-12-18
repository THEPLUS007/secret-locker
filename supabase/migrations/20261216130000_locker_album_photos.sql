begin;

-- One album per locker. Terminal rows are receipts only; file bytes are removed
-- in the same transaction. A failed transfer does not leave a reservation.
create table locker_private.album_photos (
  locker_id uuid not null references locker_private.lockers(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  author_id uuid not null,
  membership_instance_id uuid not null,
  request_id uuid not null,
  status text not null check (status in ('pending','approved','rejected','deleted')),
  original bytea,
  preview bytea,
  created_at timestamptz not null default clock_timestamp(),
  primary key (locker_id,id),
  unique (locker_id,author_id,membership_instance_id,request_id),
  check (case when status in ('pending','approved') then
    original is not null and preview is not null
    and octet_length(original) between 1 and 1048576
    and octet_length(preview) between 1 and 1048576
  else original is null and preview is null end)
);

alter table locker_private.album_photos enable row level security;
revoke all on locker_private.album_photos from public, anon, authenticated, service_role;

create function locker_private.album_member(p_locker_id uuid,p_user_id uuid)
returns uuid language sql stable set search_path = '' as $$
  select m.membership_instance_id
  from locker_private.memberships m
  join locker_private.shared_snapshots s on s.locker_id=m.locker_id
  where m.locker_id=p_locker_id and m.user_id=p_user_id
    and s.config #> '{visibility,album}' = 'true'::jsonb;
$$;
revoke all on function locker_private.album_member(uuid,uuid) from public, anon, authenticated, service_role;

create function public.locker_album_upload_scope(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_user uuid:=locker_private.caller_id(); v_period uuid;
begin
  v_period:=locker_private.album_member(p_locker_id,v_user);
  if v_period is null then raise exception using errcode='42501',message='album unavailable'; end if;
  return jsonb_build_object('authorId',v_user,'periodId',v_period);
end;
$$;

-- Only the verified media processor may call this function. It passes the
-- account and period obtained from upload_scope using the caller's own JWT.
create function public.locker_album_store_verified(
  p_locker_id uuid,p_author_id uuid,p_period_id uuid,p_request_id uuid,p_original bytea,p_preview bytea
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_photo locker_private.album_photos%rowtype;
begin
  perform 1 from locker_private.lockers where id=p_locker_id for update;
  if not found or p_period_id is null or locker_private.album_member(p_locker_id,p_author_id) is distinct from p_period_id then
    raise exception using errcode='42501',message='album unavailable';
  end if;
  select * into v_photo from locker_private.album_photos where locker_id=p_locker_id
    and author_id=p_author_id and membership_instance_id=p_period_id and request_id=p_request_id;
  if found then return jsonb_build_object('id',v_photo.id,'status',v_photo.status); end if;
  if p_request_id is null or p_original is null or p_preview is null
    or octet_length(p_original) not between 1 and 1048576 or octet_length(p_preview) not between 1 and 1048576 then
    raise exception using errcode='22023',message='invalid verified photo';
  end if;
  if (select count(*) from locker_private.album_photos where locker_id=p_locker_id and status in ('pending','approved'))>=50 then
    raise exception using errcode='P0001',message='album full';
  end if;
  insert into locker_private.album_photos(locker_id,author_id,membership_instance_id,request_id,status,original,preview)
    values(p_locker_id,p_author_id,p_period_id,p_request_id,'pending',p_original,p_preview)
    returning * into v_photo;
  return jsonb_build_object('id',v_photo.id,'status',v_photo.status);
end;
$$;

create function public.locker_album_list(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_user uuid:=locker_private.caller_id(); v_owner boolean; v_period uuid; v_result jsonb;
begin
  v_owner:=exists(select 1 from locker_private.lockers where id=p_locker_id and owner_id=v_user);
  v_period:=locker_private.album_member(p_locker_id,v_user);
  if not v_owner and v_period is null then raise exception using errcode='42501',message='album unavailable'; end if;
  select jsonb_build_object('photos',coalesce(jsonb_agg(
    jsonb_build_object('id',id,'status',status,'createdAt',created_at) order by created_at desc,id
  ),'[]'::jsonb)) into v_result
  from (
    select id,status,created_at from locker_private.album_photos where locker_id=p_locker_id
      and ((status in ('pending','approved') and v_owner) or status='approved'
        or (author_id=v_user and membership_instance_id=v_period))
    order by (status in ('pending','approved')) desc,created_at desc,id limit 100
  ) visible;
  return v_result;
end;
$$;

create function public.locker_album_image(p_locker_id uuid,p_photo_id uuid,p_original boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_user uuid:=locker_private.caller_id(); v_bytes bytea;
begin
  select case when p_original then a.original else a.preview end into v_bytes
  from locker_private.album_photos a join locker_private.lockers l on l.id=a.locker_id
  where a.locker_id=p_locker_id and a.id=p_photo_id
    and ((l.owner_id=v_user and a.status in ('pending','approved'))
      or (p_original is false and a.status='approved' and locker_private.album_member(p_locker_id,v_user) is not null));
  if v_bytes is null then raise exception using errcode='42501',message='album photo unavailable'; end if;
  return jsonb_build_object('png',replace(encode(v_bytes,'base64'),E'\n',''));
end;
$$;

create function public.locker_album_decide(p_locker_id uuid,p_photo_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user uuid:=locker_private.caller_id(); v_photo locker_private.album_photos%rowtype; v_next text;
begin
  perform locker_private.lock_owner(p_locker_id,v_user);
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
  set status=v_next, original=case when v_next='approved' then original end,
    preview=case when v_next='approved' then preview end
  where locker_id=p_locker_id and id=p_photo_id;
  return jsonb_build_object('id',v_photo.id,'status',v_next);
end;
$$;

revoke all on function public.locker_album_upload_scope(uuid),public.locker_album_list(uuid),
  public.locker_album_image(uuid,uuid,boolean),public.locker_album_decide(uuid,uuid,text),
  public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea) from public, anon, authenticated, service_role;
grant execute on function public.locker_album_upload_scope(uuid),public.locker_album_list(uuid),
  public.locker_album_image(uuid,uuid,boolean),public.locker_album_decide(uuid,uuid,text) to authenticated;
grant execute on function public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea) to service_role;

commit;
