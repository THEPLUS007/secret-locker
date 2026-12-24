begin;
insert into auth.users(id,aud,role) values
 ('12000000-0000-4000-8000-000000000001','authenticated','authenticated'),
 ('12000000-0000-4000-8000-000000000002','authenticated','authenticated'),
 ('12000000-0000-4000-8000-000000000003','authenticated','authenticated'),
 ('12000000-0000-4000-8000-0000abcdef04','authenticated','authenticated');
insert into locker_private.lockers(id,owner_id) values
 ('22000000-0000-4000-8000-000000000001','12000000-0000-4000-8000-000000000001'),
 ('22000000-0000-4000-8000-000000000002','12000000-0000-4000-8000-000000000002');
insert into locker_private.invitations(id,locker_id,recipient_id,token_hash,created_at,expires_at,status)
select ('32000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 '22000000-0000-4000-8000-000000000001','12000000-0000-4000-8000-000000000003',
 sha256(convert_to(i::text,'UTF8')),now()-interval '2 day',now()-interval '1 day',
 case when i=25 then 'issued' when i=24 then 'rejected' when i=23 then 'revoked' else 'approved' end
from generate_series(1,25) i;
insert into locker_private.invitations(id,locker_id,recipient_id,token_hash,created_at,expires_at,status) values
 ('32000000-0000-4000-8000-000000000026','22000000-0000-4000-8000-000000000001','12000000-0000-4000-8000-0000abcdef04',
 sha256(convert_to('26','UTF8')),now()-interval '3 days',now()-interval '2 days','revoked');

insert into locker_private.invitations(id,locker_id,recipient_id,token_hash,expires_at,status) values
 ('32000000-0000-4000-8000-000000000027','22000000-0000-4000-8000-000000000002','12000000-0000-4000-8000-000000000003',
 sha256(convert_to('27','UTF8')),now()+interval '1 hour','pending'),
 ('32000000-0000-4000-8000-000000000028','22000000-0000-4000-8000-000000000001','12000000-0000-4000-8000-000000000002',
 sha256(convert_to('28','UTF8')),now()+interval '1 hour','pending'),
 ('32000000-0000-4000-8000-000000000029','22000000-0000-4000-8000-000000000001','12000000-0000-4000-8000-000000000001',
 sha256(convert_to('29','UTF8')),now()+interval '1 hour','issued');

set local role authenticated;
select set_config('request.jwt.claim.sub','12000000-0000-4000-8000-000000000001',true);
do $$
declare l uuid:='22000000-0000-4000-8000-000000000001'; active jsonb; first jsonb; second jsonb; matches jsonb; search text;
begin
 active:=public.locker_invite_page(l,false);
 if jsonb_array_length(active->'rows')<>2 or active->'rows'->0->>'status'<>'pending' or active->'next'<>'null'::jsonb
 then raise exception 'active priority'; end if;
 first:=public.locker_invite_page(l,true);
 if jsonb_array_length(first->'rows')<>20 or first->'rows'->0->>'status'<>'expired' or first->>'next' is null
 then raise exception 'history paging'; end if;
 second:=public.locker_invite_page(l,true,(first->>'next')::uuid);
 if jsonb_array_length(second->'rows')<>6 or second->'next'<>'null'::jsonb or exists(
   select 1 from jsonb_array_elements(first->'rows') a, jsonb_array_elements(second->'rows') b where a->>'id'=b->>'id'
 ) or (first::text||second::text) like '%token%' then raise exception 'history cursor or disclosure';end if;
 foreach search in array array['ABCDEF04','12000000-0000-4000-8000-0000ABCDEF04'] loop
   matches:=public.locker_invite_page(l,true,null,search);
   if jsonb_array_length(matches->'rows')<>1 or matches->'rows'->0->>'recipientId'<>'12000000-0000-4000-8000-0000abcdef04'
     or matches->'next'<>'null'::jsonb or (first::text like '%abcdef04%') then raise exception 'search did not cover full history';end if;
 end loop;
 first:=public.locker_invite_page(l,true,null,'00000003');
 second:=public.locker_invite_page(l,true,(first->>'next')::uuid,'00000003');
 if jsonb_array_length(first->'rows')<>20 or jsonb_array_length(second->'rows')<>5 or second->'next'<>'null'::jsonb
   or (first::text||second::text) like '%abcdef04%' then raise exception 'filtered paging';end if;
 if public.locker_invite_page(l,true,null,'ffffffff')->'rows'<>'[]'::jsonb then raise exception 'empty search';end if;
 begin perform public.locker_invite_page(l,true,null,'12%45678');raise exception 'invalid search accepted';exception when invalid_parameter_value then null;end;
 begin perform public.locker_invite_page(l,true,null,'abcdef04'||chr(10));raise exception 'control character accepted';exception when invalid_parameter_value then null;end;
 begin perform public.locker_invite_page(l,false,null,'00000002');raise exception 'active search accepted';exception when invalid_parameter_value then null;end;
 begin perform public.locker_invite_page(l,true,(first->>'next')::uuid,'abcdef04');raise exception 'cursor from different results';exception when insufficient_privilege then null;end;
 begin perform public.locker_invite_page(l,true,'32000000-0000-4000-8000-000000000027');raise exception 'foreign cursor';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','12000000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.locker_invite_page('22000000-0000-4000-8000-000000000001',true);raise exception 'non-owner history';exception when insufficient_privilege then null;end;
 begin perform public.locker_invite_page('22000000-0000-4000-8000-000000000001',true,null,'abcdef04');raise exception 'non-owner search';exception when insufficient_privilege then null;end;
end $$;
rollback;
