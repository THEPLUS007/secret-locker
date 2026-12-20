-- Synthetic permissions and byte storage only. Run after all migrations.
begin;
insert into auth.users(id,aud,role) values
  ('10000000-0000-4000-8000-000000000071','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000072','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000073','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000074','authenticated','authenticated');
insert into locker_private.lockers(id,owner_id) values
  ('20000000-0000-4000-8000-000000000071','10000000-0000-4000-8000-000000000071');
insert into locker_private.shared_snapshots(locker_id,revision,config) values
  ('20000000-0000-4000-8000-000000000071',1,'{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}');
insert into locker_private.memberships(locker_id,user_id,membership_instance_id) values
  ('20000000-0000-4000-8000-000000000071','10000000-0000-4000-8000-000000000072','30000000-0000-4000-8000-000000000072'),
  ('20000000-0000-4000-8000-000000000071','10000000-0000-4000-8000-000000000073','30000000-0000-4000-8000-000000000073');

select set_config('album_test.locker','20000000-0000-4000-8000-000000000071',true);
select set_config('album_test.author','10000000-0000-4000-8000-000000000072',true);
select set_config('album_test.period','30000000-0000-4000-8000-000000000072',true);
select set_config('album_test.request','40000000-0000-4000-8000-000000000071',true);

do $$
begin
  if has_table_privilege('authenticated','locker_private.album_photos','SELECT') or
     has_table_privilege('service_role','locker_private.album_photos','INSERT') or
     has_function_privilege('authenticated','public.locker_album_store_verified(uuid,uuid,uuid,uuid,bytea,bytea)','EXECUTE') or
     has_function_privilege('anon','public.locker_album_image(uuid,uuid,boolean)','EXECUTE') then raise exception 'album grants'; end if;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000072';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid;
begin
  if (public.locker_album_upload_scope(l)-'admitted'-'mediaVersion') is distinct from jsonb_build_object('authorId',current_setting('album_test.author'),'periodId',current_setting('album_test.period')) then
    raise exception 'wrong upload identity';
  end if;
end;
$$;
set local role service_role;
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; a uuid:=current_setting('album_test.author')::uuid;
  p uuid:=current_setting('album_test.period')::uuid; r uuid:=current_setting('album_test.request')::uuid;
  item jsonb;
begin
  item:=public.locker_album_store_verified(l,a,p,r,decode('010203','hex'),decode('040506','hex'));
  if item->>'status' is distinct from 'pending' then raise exception 'not pending'; end if;
  if public.locker_album_store_verified(l,a,p,r,decode('07','hex'),decode('08','hex')) is distinct from item then
    raise exception 'retry was not idempotent';
  end if;
  perform set_config('album_test.photo',item->>'id',true);
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000072';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; i uuid:=current_setting('album_test.photo')::uuid;
begin
  if public.locker_album_list(l)->'photos'->0 is distinct from
    (select row from jsonb_array_elements(public.locker_album_list(l)->'photos') row
      where row->>'id'=i::text and row->>'status'='pending' and not row?'authorId') then raise exception 'invalid own status'; end if;
  if jsonb_array_length(public.locker_album_list(l)->'photos')<>1 then raise exception 'own pending missing'; end if;
  begin perform public.locker_album_image(l,i,false); raise exception 'submitter saw pending bytes'; exception when insufficient_privilege then null; end;
  begin perform public.locker_album_decide(l,i,'approve'); raise exception 'member approved'; exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000073';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; i uuid:=current_setting('album_test.photo')::uuid;
begin
  if public.locker_album_list(l) is distinct from '{"photos":[]}'::jsonb then raise exception 'pending leaked to group'; end if;
  begin perform public.locker_album_image(l,i,false); raise exception 'peer saw pending bytes'; exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000074';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid;
begin
  begin perform public.locker_album_list(l); raise exception 'outsider listed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_album_upload_scope(l); raise exception 'outsider got upload scope'; exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000071';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; i uuid:=current_setting('album_test.photo')::uuid;
begin
  if public.locker_album_image(l,i,true) is distinct from '{"png":"AQID"}'::jsonb then raise exception 'wrong original'; end if;
  perform public.locker_album_decide(l,i,'approve');
  if public.locker_album_image(l,i,true) is distinct from '{"png":"AQID"}'::jsonb then raise exception 'original changed on approval'; end if;
end;
$$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000073';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; i uuid:=current_setting('album_test.photo')::uuid;
begin
  if public.locker_album_image(l,i,false) is distinct from '{"png":"BAUG"}'::jsonb then raise exception 'wrong shared preview'; end if;
  begin perform public.locker_album_image(l,i,true); raise exception 'original leaked'; exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000071';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; i uuid:=current_setting('album_test.photo')::uuid;
begin
  perform public.locker_album_decide(l,i,'delete');
  begin perform public.locker_album_image(l,i,true); raise exception 'deleted original accessible'; exception when insufficient_privilege then null; end;
end;
$$;
set local role service_role;
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; a uuid:=current_setting('album_test.author')::uuid;
  p uuid:=current_setting('album_test.period')::uuid; r uuid:=current_setting('album_test.request')::uuid;
  item jsonb;
begin
  if public.locker_album_store_verified(l,a,p,r,decode('07','hex'),decode('08','hex'))->>'status' is distinct from 'deleted' then
    raise exception 'retry resurrected deleted photo';
  end if;
  item:=public.locker_album_store_verified(l,a,p,gen_random_uuid(),decode('01','hex'),decode('02','hex'));
  perform set_config('album_test.reject',item->>'id',true);
  item:=public.locker_album_store_verified(l,a,p,gen_random_uuid(),decode('01','hex'),decode('02','hex'));
  perform set_config('album_test.stale',item->>'id',true);
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000071';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid;
begin
  perform public.locker_album_decide(l,current_setting('album_test.reject')::uuid,'reject');
  perform public.locker_remove_member(l,current_setting('album_test.author')::uuid);
  begin perform public.locker_album_decide(l,current_setting('album_test.stale')::uuid,'approve');
    raise exception 'removed author pending submission approved'; exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000072';
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; i uuid:=current_setting('album_test.photo')::uuid;
begin
  begin perform public.locker_album_list(l); raise exception 'removed author listed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_album_image(l,i,false); raise exception 'removed author loaded file'; exception when insufficient_privilege then null; end;
end;
$$;
reset role;
do $$
begin
  if exists(select 1 from locker_private.album_photos where status in ('deleted','rejected') and (original is not null or preview is not null)) then
    raise exception 'removed bytes remained';
  end if;
end;
$$;
set local role service_role;
do $$
declare l uuid:=current_setting('album_test.locker')::uuid; a uuid:=current_setting('album_test.author')::uuid;
  p uuid:=current_setting('album_test.period')::uuid;
begin
  begin perform public.locker_album_store_verified(l,a,p,gen_random_uuid(),decode('01','hex'),decode('02','hex'));
    raise exception 'removed author stored file'; exception when insufficient_privilege then null; end;
end;
$$;
rollback;
