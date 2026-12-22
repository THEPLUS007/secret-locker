begin;

alter table locker_private.album_photos add column title text not null default '',
  add constraint album_photo_title_valid check (
    char_length(title) <= 40 and title = btrim(title)
    and title !~ '[[:cntrl:]]'
    and title !~ U&'[\200E\200F\2028-\202E\2066-\2069]'
  );

-- Legacy RPCs keep their signatures and response shape. The new reader adds
-- titles only to the already authorized rows, under the same SQL snapshot.
create function public.locker_album_named_list(p_locker_id uuid,p_shared_only boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  if p_shared_only is true then
    v_rows := public.locker_album_owner_shared(p_locker_id);
  else
    v_rows := public.locker_album_list(p_locker_id);
  end if;
  return jsonb_build_object('photos',coalesce((
    select jsonb_agg(item || jsonb_build_object('title',case
      when photo.status in ('pending','approved') then photo.title else '' end) order by pos)
    from jsonb_array_elements(v_rows->'photos') with ordinality as rows(item,pos)
    join locker_private.album_photos photo on photo.id=(item->>'id')::uuid and photo.locker_id=p_locker_id
  ),'[]'::jsonb));
end;
$$;

-- Use the existing admission/storage checks and idempotency identity. The
-- locker lock serializes even mixed legacy/new uploads. A replay never edits a title.
create function public.locker_album_store_named(
  p_locker_id uuid,p_author_id uuid,p_period_id uuid,p_request_id uuid,
  p_title text,p_original bytea,p_preview bytea
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_existing boolean; v_receipt jsonb;
begin
  perform 1 from locker_private.lockers where id=p_locker_id for update;
  select exists(select 1 from locker_private.album_photos
    where locker_id=p_locker_id and author_id=p_author_id
      and membership_instance_id=p_period_id and request_id=p_request_id)
    into v_existing;

  v_receipt := public.locker_album_store_verified(
    p_locker_id,p_author_id,p_period_id,p_request_id,p_original,p_preview);
  if not v_existing then
    update locker_private.album_photos set title=p_title
    where locker_id=p_locker_id and id=(v_receipt->>'id')::uuid;
  end if;
  return v_receipt;
end;
$$;

create function public.locker_album_rename(p_locker_id uuid,p_photo_id uuid,p_title text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  update locker_private.album_photos set title=p_title
    where locker_id=p_locker_id and id=p_photo_id and status='approved';
  if not found then raise exception using errcode='42501',message='album photo unavailable'; end if;
  return jsonb_build_object('updated',true);
end;
$$;

create function locker_private.album_clear_retired_title() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status in ('rejected','deleted') then new.title := ''; end if;
  return new;
end;
$$;
create trigger album_clear_retired_title before update of status on locker_private.album_photos
for each row execute function locker_private.album_clear_retired_title();

revoke all on function public.locker_album_named_list(uuid,boolean),
  public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea),
  public.locker_album_rename(uuid,uuid,text),locker_private.album_clear_retired_title()
  from public,anon,authenticated,service_role;
grant execute on function public.locker_album_named_list(uuid,boolean),
  public.locker_album_rename(uuid,uuid,text) to authenticated;
grant execute on function public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea) to service_role;

commit;
