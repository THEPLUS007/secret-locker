-- Disposable local Supabase/Postgres harness only, after L2 and L3 migrations.
-- Synthetic users/links; no user information from hosted projects. Always rollback.
begin;
insert into auth.users(id,aud,role) values
 ('10000000-0000-4000-8000-000000000011','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000012','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000013','authenticated','authenticated');
select set_config('invite_test.config','{"title":"합성 초안","albumTitle":"표지","theme":"paper","nameplate":"가상","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}',true);

do $$
declare rpc text;
begin
  foreach rpc in array array['public.locker_invite_create(uuid,uuid)','public.locker_invite_list(uuid)','public.locker_invite_request(text)','public.locker_invite_decide(uuid,uuid,text)','public.locker_invite_revoke(uuid,uuid)'] loop
    if has_function_privilege('anon',rpc,'EXECUTE') or has_function_privilege('service_role',rpc,'EXECUTE') or not has_function_privilege('authenticated',rpc,'EXECUTE') then raise exception 'wrong invite grant';end if;
  end loop;
  if has_table_privilege('authenticated','locker_private.invitations','SELECT') or has_table_privilege('authenticated','locker_private.invitations','INSERT') or not (select relrowsecurity from pg_class where oid='locker_private.invitations'::regclass) then raise exception 'invite table not private';end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
select set_config('invite_test.locker',public.locker_create()::text,true);
-- Do not print the one-time token; keep it in a transaction-local synthetic GUC.
do $$
declare l uuid:=current_setting('invite_test.locker')::uuid;r jsonb;
begin
  perform public.locker_save_draft(l,current_setting('invite_test.config')::jsonb,0);
  r:=public.locker_invite_create(l,'10000000-0000-4000-8000-000000000012');
  perform set_config('invite_test.token',r->>'token',true);perform set_config('invite_test.id',r->>'id',true);
  if length(r->>'token')<>64 or public.locker_invite_list(l)::text like '%'||(r->>'token')||'%' then raise exception 'bad token/list disclosure';end if;
  begin perform public.locker_invite_decide(l,(r->>'id')::uuid,'approve');raise exception 'approved without request';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_create(l,'10000000-0000-4000-8000-000000000012');raise exception 'duplicate active invite';exception when invalid_parameter_value then null;end;
end $$;
reset role;
do $$ begin
  if not exists(select 1 from locker_private.invitations where id=current_setting('invite_test.id')::uuid and token_hash=sha256(convert_to(current_setting('invite_test.token'),'UTF8'))) then raise exception 'hash mismatch';end if;
end $$;

set local role anon;
do $$ begin begin perform public.locker_invite_request(current_setting('invite_test.token'));raise exception 'anon request allowed';exception when insufficient_privilege then null;end;end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000013',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000013","role":"authenticated","is_anonymous":false}',true);
select set_config('invite_test.other',public.locker_create()::text,true);
do $$
declare l uuid:=current_setting('invite_test.locker')::uuid;i uuid:=current_setting('invite_test.id')::uuid;other uuid:=current_setting('invite_test.other')::uuid;
begin
  begin perform public.locker_invite_request(current_setting('invite_test.token'));raise exception 'forwarded link worked';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_list(l);raise exception 'outsider list allowed';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_decide(l,i,'approve');raise exception 'outsider approved';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_revoke(other,i);raise exception 'cross-locker revoke allowed';exception when insufficient_privilege then null;end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
do $$
declare l uuid:=current_setting('invite_test.locker')::uuid;
begin
  if public.locker_invite_request(current_setting('invite_test.token')) is distinct from '{"status":"pending"}'::jsonb then raise exception 'bad request';end if;
  if public.locker_invite_request(current_setting('invite_test.token')) is distinct from '{"status":"pending"}'::jsonb then raise exception 'non-idempotent pending';end if;
  if public.locker_list() is distinct from '[]'::jsonb then raise exception 'pending listed as member';end if;
  begin perform public.locker_read(l);raise exception 'pending read allowed';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_decide(l,current_setting('invite_test.id')::uuid,'approve');raise exception 'self approval allowed';exception when insufficient_privilege then null;end;
  begin perform token_hash from locker_private.invitations;raise exception 'direct hash read allowed';exception when insufficient_privilege then null;end;
end $$;

select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
do $$
declare l uuid:=current_setting('invite_test.locker')::uuid;i uuid:=current_setting('invite_test.id')::uuid;
begin
  if public.locker_invite_list(l)->0->>'status' is distinct from 'pending' then raise exception 'owner pending missing';end if;
  if public.locker_invite_decide(l,i,'approve') is distinct from '{"status":"approved"}'::jsonb then raise exception 'bad approval';end if;
  begin perform public.locker_invite_decide(l,i,'approve');raise exception 'repeat approval allowed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
do $$ begin
  begin perform public.locker_read(current_setting('invite_test.locker')::uuid);raise exception 'approved but unpublished data exposed';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_request(current_setting('invite_test.token'));raise exception 'consumed token replay';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
select public.locker_publish(current_setting('invite_test.locker')::uuid,1);
select public.locker_save_draft(current_setting('invite_test.locker')::uuid,jsonb_set(current_setting('invite_test.config')::jsonb,'{title}','"비공개 수정"'),1);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
do $$ begin if public.locker_read(current_setting('invite_test.locker')::uuid)->'draft' is distinct from current_setting('invite_test.config')::jsonb then raise exception 'private revision leaked';end if;end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
select public.locker_remove_member(current_setting('invite_test.locker')::uuid,'10000000-0000-4000-8000-000000000012');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
do $$ begin
  begin perform public.locker_read(current_setting('invite_test.locker')::uuid);raise exception 'removed member read allowed';exception when insufficient_privilege then null;end;
  begin perform public.locker_invite_request(current_setting('invite_test.token'));raise exception 'removed member replay';exception when insufficient_privilege then null;end;
end $$;

-- Fresh link can be revoked before request; expired link cannot be requested.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
do $$ declare l uuid:=current_setting('invite_test.locker')::uuid;r jsonb;begin
 r:=public.locker_invite_create(l,'10000000-0000-4000-8000-000000000012');perform set_config('invite_test.revoked_token',r->>'token',true);perform public.locker_invite_revoke(l,(r->>'id')::uuid);
 r:=public.locker_invite_create(l,'10000000-0000-4000-8000-000000000012');perform set_config('invite_test.expired_token',r->>'token',true);perform set_config('invite_test.expired_id',r->>'id',true);
end $$;
reset role;
update locker_private.invitations set created_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()-interval '2 hours' where id=current_setting('invite_test.expired_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
do $$ begin
 begin perform public.locker_invite_request(current_setting('invite_test.revoked_token'));raise exception 'revoked link accepted';exception when insufficient_privilege then null;end;
 begin perform public.locker_invite_request(current_setting('invite_test.expired_token'));raise exception 'expired link accepted';exception when insufficient_privilege then null;end;
end $$;
-- Rejected pending requests are terminal; even pending approval expires.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
do $$ declare r jsonb;begin r:=public.locker_invite_create(current_setting('invite_test.locker')::uuid,'10000000-0000-4000-8000-000000000012');perform set_config('invite_test.reject_token',r->>'token',true);perform set_config('invite_test.reject_id',r->>'id',true);end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
select public.locker_invite_request(current_setting('invite_test.reject_token'));
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
select public.locker_invite_decide(current_setting('invite_test.locker')::uuid,current_setting('invite_test.reject_id')::uuid,'reject');
do $$ declare r jsonb;begin r:=public.locker_invite_create(current_setting('invite_test.locker')::uuid,'10000000-0000-4000-8000-000000000012');perform set_config('invite_test.pending_token',r->>'token',true);perform set_config('invite_test.pending_id',r->>'id',true);end $$;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000012',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000012","role":"authenticated","is_anonymous":false}',true);
do $$ begin
 begin perform public.locker_invite_request(current_setting('invite_test.reject_token'));raise exception 'rejected replay accepted';exception when insufficient_privilege then null;end;
end $$;
select public.locker_invite_request(current_setting('invite_test.pending_token'));
reset role;
update locker_private.invitations set created_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()-interval '2 hours' where id=current_setting('invite_test.pending_id')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000011',true);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000011","role":"authenticated","is_anonymous":false}',true);
do $$ begin
 begin perform public.locker_invite_decide(current_setting('invite_test.locker')::uuid,current_setting('invite_test.pending_id')::uuid,'approve');raise exception 'expired approval allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
rollback;
