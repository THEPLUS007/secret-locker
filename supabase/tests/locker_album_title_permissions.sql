begin;
insert into auth.users(id,aud,role) values
 ('10000000-0000-4000-8000-000000000061','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000062','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000063','authenticated','authenticated');

select set_config('title.l','20000000-0000-4000-8000-000000000061',true);
select set_config('title.a','10000000-0000-4000-8000-000000000061',true);
select set_config('title.b','10000000-0000-4000-8000-000000000062',true);
select set_config('title.c','10000000-0000-4000-8000-000000000063',true);
select set_config('title.bp','30000000-0000-4000-8000-000000000062',true);
select set_config('title.br','40000000-0000-4000-8000-000000000062',true);

insert into locker_private.lockers(id,owner_id)
values(current_setting('title.l')::uuid,current_setting('title.a')::uuid);
insert into locker_private.memberships(locker_id,user_id,membership_instance_id) values
 (current_setting('title.l')::uuid,current_setting('title.b')::uuid,current_setting('title.bp')::uuid),
 (current_setting('title.l')::uuid,current_setting('title.c')::uuid,gen_random_uuid());

-- Old Edge store produces an unnamed entry. Private readers stay gated.
set local role service_role;
select set_config('title.old',public.locker_album_store_verified(
 current_setting('title.l')::uuid,current_setting('title.a')::uuid,current_setting('title.l')::uuid,
 gen_random_uuid(),decode('ffd8ff','hex'),decode('01','hex'))->>'id',true);
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('title.a'),true);
do $$
declare l uuid:=current_setting('title.l')::uuid; old_id uuid:=current_setting('title.old')::uuid;
begin
 if (public.locker_album_named_list(l,false)#>>'{photos,0,title}') is distinct from '' then raise exception 'legacy title'; end if;
 if (public.locker_album_list(l)#>'{photos,0}') ? 'title' then raise exception 'legacy response changed'; end if;
 if public.locker_album_named_list(l,true) is distinct from '{"photos":[]}'::jsonb then raise exception 'private owner shared reader'; end if;
 if public.locker_album_image(l,old_id,true) is distinct from '{"jpeg":"/9j/"}'::jsonb then raise exception 'legacy bytes'; end if;
end $$;
select 'PASS old contract and bytes; private album hidden in shared reader';

reset role;
insert into locker_private.shared_snapshots(locker_id,revision,config) values
 (current_setting('title.l')::uuid,1,'{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}');
set local role service_role;
select set_config('title.pending',public.locker_album_store_named(
 current_setting('title.l')::uuid,current_setting('title.b')::uuid,current_setting('title.bp')::uuid,
 current_setting('title.br')::uuid,'사진 한 장',decode('ffd8ff','hex'),decode('02','hex'))->>'id',true);
select public.locker_album_store_named(
 current_setting('title.l')::uuid,current_setting('title.b')::uuid,current_setting('title.bp')::uuid,
 current_setting('title.br')::uuid,'바꾸면 안 되는 이름',decode('ffd8ff','hex'),decode('02','hex'));
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('title.a'),true);
do $$
declare l uuid:=current_setting('title.l')::uuid; pending uuid:=current_setting('title.pending')::uuid;
begin
 if not (public.locker_album_named_list(l,false)->'photos') @>
   jsonb_build_array(jsonb_build_object('id',pending,'title','사진 한 장','status','pending'))
 then raise exception 'owner pending title and same-request retry'; end if;
 if exists(select 1 from jsonb_array_elements(public.locker_album_named_list(l,true)->'photos') p
    where p->>'id'=pending::text) then raise exception 'pending shown in shared reader'; end if;
 begin perform public.locker_album_rename(l,pending,'pending edit');
   raise exception 'pending rename permitted'; exception when insufficient_privilege then null; end;
end $$;
select 'PASS private pending owner review and first title wins';

select set_config('request.jwt.claim.sub',current_setting('title.b'),true);
do $$
declare l uuid:=current_setting('title.l')::uuid; pending uuid:=current_setting('title.pending')::uuid;
begin
 if not (public.locker_album_named_list(l,false)->'photos') @>
   jsonb_build_array(jsonb_build_object('id',pending,'title','사진 한 장','status','pending'))
 then raise exception 'author cannot see own pending title'; end if;
 begin perform public.locker_album_rename(l,pending,'from author');
   raise exception 'member edit permitted'; exception when insufficient_privilege then null; end;
 begin perform public.locker_album_named_list(l,true);
   raise exception 'member owner reader permitted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub',current_setting('title.c'),true);
do $$
begin
 if exists(select 1 from jsonb_array_elements(public.locker_album_named_list(current_setting('title.l')::uuid,false)->'photos') p
    where p->>'id'=current_setting('title.pending')) then raise exception 'pending leaked to other member'; end if;
end $$;
select 'PASS author only pending access; unrelated member cannot see it';

select set_config('request.jwt.claim.sub',current_setting('title.a'),true);
select public.locker_album_decide(current_setting('title.l')::uuid,current_setting('title.pending')::uuid,'approve');
do $$
declare l uuid:=current_setting('title.l')::uuid; photo uuid:=current_setting('title.pending')::uuid;
begin
 for i in 1..3 loop
   begin
    perform public.locker_album_rename(l,photo,case i when 1 then repeat('가',41)
      when 2 then E'a\nb' else U&'a\202Eb' end);
    raise exception 'invalid title accepted';
   exception when check_violation then null;
   end;
 end loop;
 perform public.locker_album_rename(l,photo,repeat('🚀',40));
 perform public.locker_album_rename(l,photo,'');
 if not (public.locker_album_named_list(l,true)->'photos') @>
   jsonb_build_array(jsonb_build_object('id',photo,'title','')) then raise exception 'clear title'; end if;
 perform public.locker_album_rename(l,photo,'승인된 이름');
end $$;
select set_config('request.jwt.claim.sub',current_setting('title.c'),true);
do $$
declare l uuid:=current_setting('title.l')::uuid; photo uuid:=current_setting('title.pending')::uuid;
begin
 if not (public.locker_album_named_list(l,false)->'photos') @>
   jsonb_build_array(jsonb_build_object('id',photo,'title','승인된 이름')) then raise exception 'approved title missing'; end if;
 begin perform public.locker_album_rename(l,photo,'other member');
   raise exception 'member edit permitted'; exception when insufficient_privilege then null; end;
end $$;
select 'PASS approved title, validation, 40 Unicode characters, clear and owner-only update';

reset role;
delete from locker_private.memberships where locker_id=current_setting('title.l')::uuid and user_id=current_setting('title.b')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('title.b'),true);
do $$
declare l uuid:=current_setting('title.l')::uuid; photo uuid:=current_setting('title.pending')::uuid;
begin
 begin perform public.locker_album_named_list(l,false);
   raise exception 'removed member list permitted'; exception when insufficient_privilege then null; end;
 begin perform public.locker_album_rename(l,photo,'removed');
   raise exception 'removed member edit permitted'; exception when insufficient_privilege then null; end;
 begin perform title from locker_private.album_photos;
   raise exception 'direct table read permitted'; exception when insufficient_privilege then null; end;
 if has_function_privilege('authenticated','public.locker_album_store_named(uuid,uuid,uuid,uuid,text,bytea,bytea)','execute')
   or has_function_privilege('anon','public.locker_album_named_list(uuid,boolean)','execute')
   or has_function_privilege('anon','public.locker_album_rename(uuid,uuid,text)','execute')
 then raise exception 'unexpected function grants'; end if;
end $$;
select set_config('request.jwt.claim.sub',current_setting('title.a'),true);
select public.locker_album_decide(current_setting('title.l')::uuid,current_setting('title.pending')::uuid,'delete');
reset role;
do $$ begin
 if (select title from locker_private.album_photos where id=current_setting('title.pending')::uuid) is distinct from ''
 then raise exception 'deleted title retained'; end if;
end $$;
select 'PASS removed member denied, privileges scoped, deletion clears title';
rollback;
