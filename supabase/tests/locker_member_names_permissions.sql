begin;
insert into auth.users(id,aud,role)
select ('11000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'authenticated','authenticated'
from generate_series(1,4) i;
insert into locker_private.lockers(id,owner_id) values
 ('21000000-0000-4000-8000-000000000001','11000000-0000-4000-8000-000000000001'),
 ('21000000-0000-4000-8000-000000000002','11000000-0000-4000-8000-000000000004');
insert into locker_private.memberships(locker_id,user_id,membership_instance_id) values
 ('21000000-0000-4000-8000-000000000001','11000000-0000-4000-8000-000000000002','31000000-0000-4000-8000-000000000002'),
 ('21000000-0000-4000-8000-000000000001','11000000-0000-4000-8000-000000000003','31000000-0000-4000-8000-000000000003'),
 ('21000000-0000-4000-8000-000000000002','11000000-0000-4000-8000-000000000002','31000000-0000-4000-8000-000000000004');
select set_config('mn.l','21000000-0000-4000-8000-000000000001',true),
 set_config('mn.other','21000000-0000-4000-8000-000000000002',true),
 set_config('mn.a','11000000-0000-4000-8000-000000000001',true),
 set_config('mn.b','11000000-0000-4000-8000-000000000002',true),
 set_config('mn.c','11000000-0000-4000-8000-000000000003',true),
 set_config('mn.ib','31000000-0000-4000-8000-000000000002',true),
 set_config('mn.ic','31000000-0000-4000-8000-000000000003',true);
do $$ begin
 if has_table_privilege('authenticated','locker_private.memberships','UPDATE') or
 has_function_privilege('anon','public.locker_member_names(uuid)','execute') or
 has_function_privilege('service_role','public.locker_member_name_save(uuid,uuid,uuid,text)','execute')
 then raise exception 'unexpected grant'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('mn.a'),true);
do $$
declare l uuid:=current_setting('mn.l'); b uuid:=current_setting('mn.b'); c uuid:=current_setting('mn.c');
 ib uuid:=current_setting('mn.ib'); ic uuid:=current_setting('mn.ic'); invalid text;
begin
 if jsonb_array_length(public.locker_member_names(l))<>2 or
    public.locker_member_names(l)->0->'name' is distinct from 'null'::jsonb then raise exception 'old membership default'; end if;
 perform public.locker_member_name_save(l,b,ib,'같은 이름');
 perform public.locker_member_name_save(l,c,ic,'같은 이름');
 foreach invalid in array array[' ','   이름','이름'||chr(160),'이름'||chr(10)||'추가','<img>',chr(8238)||'이름',chr(133)||'이름',repeat('가',25)] loop
  begin perform public.locker_member_name_save(l,b,ib,invalid);raise exception 'invalid name stored';exception when invalid_parameter_value then null;end;
 end loop;
 begin perform public.locker_member_names(current_setting('mn.other')::uuid);raise exception 'cross locker read';exception when insufficient_privilege then null;end;
 begin perform public.locker_member_name_save(current_setting('mn.other')::uuid,b,ib,'다른 곳');raise exception 'cross locker write';exception when insufficient_privilege then null;end;
end $$;

select set_config('request.jwt.claim.sub',current_setting('mn.b'),true);
do $$
declare l uuid:=current_setting('mn.l'); b uuid:=current_setting('mn.b'); c uuid:=current_setting('mn.c');
 ib uuid:=current_setting('mn.ib'); ic uuid:=current_setting('mn.ic');
begin
 if jsonb_array_length(public.locker_member_names(l))<>1 or public.locker_member_names(l)->0->>'id'<>b::text
 then raise exception 'member saw peer names'; end if;
 if public.locker_member_names(current_setting('mn.other')::uuid)->0->'name' is distinct from 'null'::jsonb
 then raise exception 'name propagated across lockers'; end if;
 begin perform public.locker_member_name_save(l,c,ic,'다른 사람');raise exception 'peer write';exception when insufficient_privilege then null;end;
 if public.locker_member_name_save(l,b,ib,'내 이름')->>'name'<>'내 이름' then raise exception 'self update failed';end if;
 if public.locker_member_name_save(l,b,ib,null)->'name' is distinct from 'null'::jsonb then raise exception 'clear failed';end if;
 perform public.locker_member_name_save(l,b,ib,'이전 가입 이름');
end $$;
select set_config('request.jwt.claims','{"is_anonymous":true}',true);
do $$ begin
 begin perform public.locker_member_names(current_setting('mn.l')::uuid);raise exception 'anonymous-auth read';exception when insufficient_privilege then null;end;
 begin perform public.locker_member_name_save(current_setting('mn.l')::uuid,current_setting('mn.b')::uuid,current_setting('mn.ib')::uuid,'익명');
 raise exception 'anonymous-auth write';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claims','{}',true);
reset role;
delete from locker_private.memberships where locker_id=current_setting('mn.l')::uuid and user_id=current_setting('mn.b')::uuid;
set local role authenticated;
do $$ begin
 begin perform public.locker_member_names(current_setting('mn.l')::uuid);raise exception 'removed member read';exception when insufficient_privilege then null;end;
 begin perform public.locker_member_name_save(current_setting('mn.l')::uuid,current_setting('mn.b')::uuid,current_setting('mn.ib')::uuid,'탈퇴');
 raise exception 'removed member write';exception when insufficient_privilege then null;end;
end $$;
reset role;
insert into locker_private.memberships(locker_id,user_id) values(current_setting('mn.l')::uuid,current_setting('mn.b')::uuid);
set local role authenticated;
do $$ begin
 if public.locker_member_names(current_setting('mn.l')::uuid)->0->'name' is distinct from 'null'::jsonb then raise exception 'rejoin restored old name';end if;
 begin perform public.locker_member_name_save(current_setting('mn.l')::uuid,current_setting('mn.b')::uuid,current_setting('mn.ib')::uuid,'오래된 저장');
 raise exception 'stale membership update';exception when insufficient_privilege then null;end;
end $$;
rollback;
