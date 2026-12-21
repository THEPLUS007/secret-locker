-- Synthetic permission checks; bytes passed to the trusted RPC stand in for
-- images already verified by the independently tested Edge handler.
begin;
insert into auth.users(id,aud,role) values
  ('10000000-0000-4000-8000-000000000091','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000092','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000093','authenticated','authenticated');
select set_config('owner_album.l','20000000-0000-4000-8000-000000000091',true);
select set_config('owner_album.a','10000000-0000-4000-8000-000000000091',true);
select set_config('owner_album.b','10000000-0000-4000-8000-000000000092',true);
select set_config('owner_album.p','30000000-0000-4000-8000-000000000092',true);
insert into locker_private.lockers(id,owner_id)
values(current_setting('owner_album.l')::uuid,current_setting('owner_album.a')::uuid);
insert into locker_private.memberships(locker_id,user_id,membership_instance_id)
values(current_setting('owner_album.l')::uuid,current_setting('owner_album.b')::uuid,current_setting('owner_album.p')::uuid);

set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('owner_album.a'),true);
do $$
declare l uuid:=current_setting('owner_album.l')::uuid; scope jsonb;
begin
  scope:=public.locker_album_upload_scope(l);
  if scope is distinct from jsonb_build_object('admitted',true,'authorId',current_setting('owner_album.a'),'periodId',l,'mediaVersion',2) then
    raise exception 'owner was not admitted to private locker';
  end if;
  begin
    perform public.locker_album_store_verified(l,current_setting('owner_album.a')::uuid,l,gen_random_uuid(),decode('01','hex'),decode('02','hex'));
    raise exception 'client called trusted store';
  exception when insufficient_privilege then null; end;
end;
$$;

set local role service_role;
do $$
declare l uuid:=current_setting('owner_album.l')::uuid; a uuid:=current_setting('owner_album.a')::uuid;
  r uuid:=gen_random_uuid(); item jsonb;
begin
  item:=public.locker_album_store_verified(l,a,l,r,decode('ffd8ff'||repeat('01',4999997),'hex'),decode('89504e47','hex'));
  if item->>'status' is distinct from 'approved' then raise exception 'owner image not approved'; end if;
  if public.locker_album_store_verified(l,a,l,r,decode('01','hex'),decode('02','hex')) is distinct from item then
    raise exception 'owner retry duplicated';
  end if;
  perform set_config('owner_album.owner_photo',item->>'id',true);
  begin
    perform public.locker_album_store_verified(l,a,l,gen_random_uuid(),decode(repeat('01',5000001),'hex'),decode('02','hex'));
    raise exception 'accepted over 5000000';
  exception when invalid_parameter_value then null; end;
end;
$$;

set local role authenticated;
do $$
declare l uuid:=current_setting('owner_album.l')::uuid; i uuid:=current_setting('owner_album.owner_photo')::uuid;
begin
  if octet_length(decode(public.locker_album_image(l,i,true)->>'jpeg','base64')) is distinct from 5000000 then
    raise exception 'owner JPEG original incorrect';
  end if;
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.b'),true);
  begin perform public.locker_album_upload_scope(l); raise exception 'member admitted before sharing'; exception when insufficient_privilege then null; end;
  begin perform public.locker_album_list(l); raise exception 'private album listed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_album_image(l,i,false); raise exception 'private image visible'; exception when insufficient_privilege then null; end;
end;
$$;

reset role;
insert into locker_private.shared_snapshots(locker_id,revision,config) values
  (current_setting('owner_album.l')::uuid,1,'{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}');

set local role authenticated;
do $$
declare l uuid:=current_setting('owner_album.l')::uuid; i uuid:=current_setting('owner_album.owner_photo')::uuid;
  scope jsonb;
begin
  if public.locker_album_image(l,i,false) is distinct from jsonb_build_object('png','iVBORw==') then
    raise exception 'member did not see owner preview';
  end if;
  begin perform public.locker_album_image(l,i,true); raise exception 'member saw owner original'; exception when insufficient_privilege then null; end;
  scope:=public.locker_album_upload_scope(l);
  if scope->>'periodId' is distinct from current_setting('owner_album.p') then raise exception 'member admission lacks current period'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.a'),true);
  if public.locker_album_upload_scope(l)->>'admitted' is distinct from 'true' then raise exception 'third mixed attempt rejected'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.b'),true);
  if not (public.locker_album_upload_scope(l) ? 'retryAfter') then raise exception 'fourth mixed attempt was admitted'; end if;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000093',true);
  begin perform public.locker_album_list(l); raise exception 'outsider listed'; exception when insufficient_privilege then null; end;
end;
$$;

set local role service_role;
do $$
declare l uuid:=current_setting('owner_album.l')::uuid; b uuid:=current_setting('owner_album.b')::uuid;
  item jsonb;
begin
  begin
    perform public.locker_album_store_verified(l,b,l,gen_random_uuid(),decode('01','hex'),decode('02','hex'));
    raise exception 'member accepted as owner';
  exception when insufficient_privilege then null; end;
  item:=public.locker_album_store_verified(l,b,current_setting('owner_album.p')::uuid,gen_random_uuid(),decode('ffd8ff','hex'),decode('89504e47','hex'));
  if item->>'status' is distinct from 'pending' then raise exception 'member bypassed approval'; end if;
  perform set_config('owner_album.member_photo',item->>'id',true);
end;
$$;

set local role authenticated;
do $$
declare l uuid:=current_setting('owner_album.l')::uuid; i uuid:=current_setting('owner_album.member_photo')::uuid;
begin
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.b'),true);
  begin perform public.locker_album_image(l,i,false); raise exception 'member saw pending bytes'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.a'),true);
  perform public.locker_album_decide(l,i,'approve');
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.b'),true);
  if public.locker_album_image(l,i,false) is distinct from jsonb_build_object('png','iVBORw==') then
    raise exception 'approved member preview unavailable';
  end if;
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.a'),true);
  perform public.locker_remove_member(l,current_setting('owner_album.b')::uuid);
  perform set_config('request.jwt.claim.sub',current_setting('owner_album.b'),true);
  begin perform public.locker_album_image(l,i,false); raise exception 'removed member saw image'; exception when insufficient_privilege then null; end;
  begin perform public.locker_album_upload_scope(l); raise exception 'removed member admitted'; exception when insufficient_privilege then null; end;
end;
$$;
rollback;
