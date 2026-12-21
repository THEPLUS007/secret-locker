begin;

-- Owner's in-scene reader. Keep moderation rows inside the database.
create function public.locker_album_owner_shared(p_locker_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := locker_private.caller_id();
  v_photos jsonb;
begin
  if not exists (select 1 from locker_private.lockers
                 where id = p_locker_id and owner_id = v_user) then
    raise exception using errcode='42501', message='album unavailable';
  end if;
  if not exists (select 1 from locker_private.shared_snapshots
                 where locker_id = p_locker_id and config #> '{visibility,album}' = 'true'::jsonb) then
    return '{"photos":[]}'::jsonb;
  end if;
  select jsonb_agg(photo order by pos) into v_photos
    from jsonb_array_elements(public.locker_album_list(p_locker_id)->'photos')
      with ordinality as items(photo,pos)
    where photo->>'status' = 'approved';
  return jsonb_build_object('photos',coalesce(v_photos,'[]'::jsonb));
end;
$$;

revoke all on function public.locker_album_owner_shared(uuid) from public, anon, authenticated, service_role;
grant execute on function public.locker_album_owner_shared(uuid) to authenticated;

commit;
