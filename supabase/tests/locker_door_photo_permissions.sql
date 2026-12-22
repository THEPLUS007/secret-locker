-- Synthetic rows in a disposable database. A header-shaped byte sequence
-- stands in for media already verified by the separately tested Edge codec.
begin;
insert into auth.users(id,aud,role) values
 ('10000000-0000-4000-8000-000000000081','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000082','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000083','authenticated','authenticated');
select set_config('frame.a','10000000-0000-4000-8000-000000000081',true);
select set_config('frame.b','10000000-0000-4000-8000-000000000082',true);
select set_config('frame.c','10000000-0000-4000-8000-000000000083',true);
select set_config('frame.l','20000000-0000-4000-8000-000000000081',true);
select set_config('frame.r','30000000-0000-4000-8000-000000000081',true);
select set_config('frame.png','89504e470d0a1a0a0000000d4948445200000180000001b0',true);
insert into locker_private.lockers(id,owner_id) values(current_setting('frame.l')::uuid,current_setting('frame.a')::uuid);
insert into locker_private.memberships(locker_id,user_id)
values(current_setting('frame.l')::uuid,current_setting('frame.b')::uuid);
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('frame.a'),true);
select public.locker_save_draft(current_setting('frame.l')::uuid,
  '{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"가상","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}',0);
select public.locker_publish(current_setting('frame.l')::uuid,1);
do $$
declare l uuid:=current_setting('frame.l')::uuid;
begin
  if public.locker_door_photo_read(l,1) is distinct from '{"revision":1,"png":null}'::jsonb then
    raise exception 'legacy frame should be absent';
  end if;
  for i in 1..3 loop
    if not (public.locker_door_photo_scope(l,1)->>'admitted')::boolean then raise exception 'owner admission'; end if;
  end loop;
  if not (public.locker_album_upload_scope(l) ? 'retryAfter') then raise exception 'frame and album rate window differ'; end if;
end; $$;
reset role;

set local role service_role;
do $$
declare l uuid:=current_setting('frame.l')::uuid; a uuid:=current_setting('frame.a')::uuid;
  r uuid:=current_setting('frame.r')::uuid; png text:=current_setting('frame.png');
begin
  for i in 1..50 loop
    perform public.locker_album_store_verified(l,a,l,gen_random_uuid(),decode('ffd8ff','hex'),decode('01','hex'));
  end loop;
  begin perform public.locker_door_photo_store(l,a,r,1,decode('ffd8ff','hex'),decode(png||'01','hex'));
    raise exception 'accepted 51st logical slot';
  exception when raise_exception then if sqlerrm<>'album full' then raise; end if; end;
end; $$;
reset role;
delete from locker_private.album_photos where id=(
 select id from locker_private.album_photos where locker_id=current_setting('frame.l')::uuid limit 1
);
set local role service_role;
do $$
declare l uuid:=current_setting('frame.l')::uuid; a uuid:=current_setting('frame.a')::uuid;
  r uuid:=current_setting('frame.r')::uuid; png text:=current_setting('frame.png');
begin
  if public.locker_door_photo_store(l,a,r,1,decode('ffd8ff','hex'),decode(png||'01','hex'))
     is distinct from '{"revision":2}'::jsonb then raise exception 'draft upload revision'; end if;
  if public.locker_door_photo_store(l,a,r,1,decode('abcd','hex'),decode(png||'99','hex'))
     is distinct from '{"revision":2}'::jsonb then raise exception 'idempotency'; end if;
  begin perform public.locker_album_store_verified(l,a,l,gen_random_uuid(),decode('ffd8ff','hex'),decode('01','hex'));
    raise exception 'album bypassed shared slot'; exception when raise_exception then if sqlerrm<>'album full' then raise; end if; end;
  begin perform public.locker_door_photo_store(l,a,gen_random_uuid(),1,decode('ffd8ff','hex'),decode(png||'99','hex'));
    raise exception 'stale write permitted'; exception when serialization_failure then null; end;
  begin perform public.locker_door_photo_store(l,current_setting('frame.b')::uuid,gen_random_uuid(),2,
    decode('ffd8ff','hex'),decode(png||'ff','hex'));
    raise exception 'nonowner trusted write'; exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('frame.a'),true);
do $$
declare l uuid:=current_setting('frame.l')::uuid; png text:=current_setting('frame.png');
begin
  if public.locker_door_photo_receipt(l,current_setting('frame.r')::uuid) is distinct from '{"revision":2}'::jsonb then
    raise exception 'receipt absent after upload';
  end if;
  if public.locker_door_photo_read(l,2) is distinct from jsonb_build_object('revision',2,'png',encode(decode(png||'01','hex'),'base64')) then
    raise exception 'owner draft crop, original exclusion, or replay failed';
  end if;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('frame.b'),true);
do $$
declare l uuid:=current_setting('frame.l')::uuid;
begin
  if public.locker_door_photo_read(l,1) is distinct from '{"revision":1,"png":null}'::jsonb then raise exception 'draft disclosed'; end if;
  begin perform public.locker_door_photo_read(l,2); raise exception 'unshared revision disclosed';
    exception when serialization_failure then null; end;
  begin perform public.locker_door_photo_scope(l,1); raise exception 'member upload admission';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_door_photo_remove(l,1); raise exception 'member removed photo';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_door_photo_receipt(l,current_setting('frame.r')::uuid); raise exception 'member saw receipt';
    exception when insufficient_privilege then null; end;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('frame.a'),true);
select public.locker_publish(current_setting('frame.l')::uuid,2);
reset role;
set local role service_role;
select public.locker_door_photo_store(current_setting('frame.l')::uuid,current_setting('frame.a')::uuid,
  gen_random_uuid(),2,decode('ffd8ff','hex'),decode(current_setting('frame.png')||'02','hex'));
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('frame.b'),true);
do $$
declare l uuid:=current_setting('frame.l')::uuid; png text:=current_setting('frame.png');
begin
  if public.locker_door_photo_read(l,2)->>'png' is distinct from encode(decode(png||'01','hex'),'base64') then
    raise exception 'replacement changed old shared crop';
  end if;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('frame.a'),true);
select public.locker_publish(current_setting('frame.l')::uuid,3);
select public.locker_door_photo_remove(current_setting('frame.l')::uuid,3);
reset role;
set local role service_role;
do $$
declare l uuid:=current_setting('frame.l')::uuid;
begin
  begin perform public.locker_album_store_verified(l,current_setting('frame.a')::uuid,l,gen_random_uuid(),
    decode('ffd8ff','hex'),decode('01','hex'));
    raise exception 'album bypassed published-only door slot';
  exception when raise_exception then if sqlerrm<>'album full' then raise; end if; end;
end; $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('frame.b'),true);
do $$
begin
  if public.locker_door_photo_read(current_setting('frame.l')::uuid,3)->>'png'
      is distinct from encode(decode(current_setting('frame.png')||'02','hex'),'base64') then
    raise exception 'updated crop missing or unpublished removal leaked';
  end if;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('frame.a'),true);
select public.locker_publish(current_setting('frame.l')::uuid,4);
reset role;
set local role service_role;
select public.locker_album_store_verified(current_setting('frame.l')::uuid,current_setting('frame.a')::uuid,
  current_setting('frame.l')::uuid,gen_random_uuid(),decode('ffd8ff','hex'),decode('01','hex'));
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('frame.b'),true);
do $$ begin
  if public.locker_door_photo_read(current_setting('frame.l')::uuid,4)
      is distinct from '{"revision":4,"png":null}'::jsonb then raise exception 'published removal not reflected'; end if;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('frame.a'),true);
select public.locker_remove_member(current_setting('frame.l')::uuid,current_setting('frame.b')::uuid);
do $$
declare who text;
begin
  foreach who in array array[current_setting('frame.b'),current_setting('frame.c')] loop
    perform set_config('request.jwt.claim.sub',who,true);
    begin perform public.locker_door_photo_read(current_setting('frame.l')::uuid,4); raise exception 'nonmember read';
    exception when insufficient_privilege then null; end;
  end loop;
  if has_function_privilege('anon','public.locker_door_photo_read(uuid,bigint)','execute')
    or has_function_privilege('authenticated','public.locker_door_photo_store(uuid,uuid,uuid,bigint,bytea,bytea)','execute')
    then raise exception 'unexpected RPC grant'; end if;
end; $$;
reset role;
do $$ begin
  if exists(select 1 from locker_private.door_photo_drafts) or exists(select 1 from locker_private.door_photo_snapshots) then
    raise exception 'removed media retained';
  end if;
end; $$;
rollback;
