-- Run ONLY against a disposable, local Supabase database after the migration.
-- No real identities, no lasting fixture writes: fail fast and ROLLBACK.
-- psql -X -v ON_ERROR_STOP=1 -f supabase/tests/locker_l2_permissions.sql
begin;

-- Test as the DB administrator only for fixture creation and catalog assertions.
insert into auth.users(id,aud,role) values
 ('10000000-0000-4000-8000-000000000001','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000002','authenticated','authenticated'),
 ('10000000-0000-4000-8000-000000000003','authenticated','authenticated');
select set_config('locker_test.config1', '{"title":"가상 초안 1","albumTitle":"가상 표지","theme":"sage","nameplate":"가상","clothes":true,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}', true);
select set_config('locker_test.config2', jsonb_set(current_setting('locker_test.config1')::jsonb,'{title}','"가상 초안 2"')::text, true);

do $$
declare rpc text;
begin
  foreach rpc in array array['public.locker_create()','public.locker_list()','public.locker_read(uuid)','public.locker_save_draft(uuid,jsonb,bigint)','public.locker_publish(uuid,bigint)','public.locker_remove_member(uuid,uuid)'] loop
    if has_function_privilege('anon',rpc,'EXECUTE') or has_function_privilege('service_role',rpc,'EXECUTE') or not has_function_privilege('authenticated',rpc,'EXECUTE') then
      raise exception 'RPC grants not restricted: %',rpc;
    end if;
  end loop;
  if (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='locker_private' and c.relkind='r' and c.relrowsecurity) <> 4 then
    raise exception 'all private tables must have RLS';
  end if;
  if has_schema_privilege('authenticated','locker_private','USAGE') or has_schema_privilege('anon','locker_private','USAGE') then
    raise exception 'client private schema grant';
  end if;
  if has_table_privilege('authenticated','locker_private.drafts','SELECT') or
     has_table_privilege('authenticated','locker_private.shared_snapshots','UPDATE') or
     has_table_privilege('authenticated','locker_private.memberships','INSERT') or
     has_table_privilege('authenticated','locker_private.lockers','UPDATE') then
    raise exception 'client table grant';
  end if;
end $$;

-- The same role/verified JWT claims that PostgREST would set, NOT client supplied role data.
set local role anon;
select set_config('request.jwt.claims','{"role":"anon"}',true);
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin perform public.locker_list(); raise exception 'anon list allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_create(); raise exception 'anon create allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_read('10000000-0000-4000-8000-000000000001'); raise exception 'anon read allowed'; exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  begin perform public.locker_list(); raise exception 'authenticated without sub allowed'; exception when insufficient_privilege then null; end;
end $$;
-- Supabase anonymous-auth JWT still maps to authenticated.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":true}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$ begin
  begin perform public.locker_create(); raise exception 'anonymous-auth create allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_list(); raise exception 'anonymous-auth list allowed'; exception when insufficient_privilege then null; end;
end $$;

-- A creates their locker with auth.uid() and no owner field.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('locker_test.a',public.locker_create()::text,true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; cfg jsonb := current_setting('locker_test.config1')::jsonb; r jsonb;
begin
  if public.locker_read(a)->>'role' is distinct from 'owner' then raise exception 'A not owner'; end if;
  begin perform public.locker_publish(a,0); raise exception 'published missing draft'; exception when serialization_failure then null; end;
  begin perform public.locker_save_draft(a,cfg||'{"photoImage":"forbidden"}'::jsonb,0); raise exception 'accepted image'; exception when invalid_parameter_value then null; end;
  begin perform public.locker_save_draft(a,cfg||'{"owner_id":"forbidden"}'::jsonb,0); raise exception 'accepted owner spoof'; exception when invalid_parameter_value then null; end;
  begin perform public.locker_save_draft(a,jsonb_set(cfg,'{visibility}','[]'),0); raise exception 'accepted invalid visibility'; exception when invalid_parameter_value then null; end;
  begin perform public.locker_save_draft(a,null,0); raise exception 'accepted null config'; exception when invalid_parameter_value then null; end;
  r:=public.locker_save_draft(a,cfg,0);
  if r->'draft' is distinct from cfg or r->>'revision' is distinct from '1' or r->>'sharedRevision' is not null then raise exception 'bad initial save'; end if;
  begin update locker_private.lockers set owner_id='10000000-0000-4000-8000-000000000003' where id=a; raise exception 'direct owner change allowed'; exception when insufficient_privilege then null; end;
  begin insert into locker_private.memberships values(a,'10000000-0000-4000-8000-000000000003'); raise exception 'direct member insert allowed'; exception when insufficient_privilege then null; end;
  begin perform locker_private.lock_owner(a,'10000000-0000-4000-8000-000000000003'); raise exception 'internal helper exposed'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Prepared membership only: invitation/add-member API intentionally absent.
insert into locker_private.memberships(locker_id,user_id) values
 (current_setting('locker_test.a')::uuid,'10000000-0000-4000-8000-000000000002');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select set_config('locker_test.b',public.locker_create()::text,true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; b uuid := current_setting('locker_test.b')::uuid; cfg jsonb := current_setting('locker_test.config1')::jsonb; l jsonb;
begin
  l:=public.locker_list();
  if not l @> jsonb_build_array(jsonb_build_object('id',a,'role','member','hasShared',false),jsonb_build_object('id',b,'role','owner','hasShared',false)) or jsonb_array_length(l)<>2 then raise exception 'per-locker roles wrong'; end if;
  begin perform public.locker_read(a); raise exception 'unpublished content exposed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_save_draft(a,cfg,1); raise exception 'member draft write allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_publish(a,1); raise exception 'member publish allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_remove_member(a,'10000000-0000-4000-8000-000000000002'); raise exception 'member remove allowed'; exception when insufficient_privilege then null; end;
  begin perform config from locker_private.drafts where locker_id=a; raise exception 'member direct private read allowed'; exception when insufficient_privilege then null; end;
  perform public.locker_save_draft(b,cfg,0);
end $$;

-- A explicitly publishes version 1. A cannot access B's private locker.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; b uuid := current_setting('locker_test.b')::uuid;
begin
  begin perform public.locker_read(b); raise exception 'A read unrelated B'; exception when insufficient_privilege then null; end;
  perform public.locker_publish(a,1);
end $$;

-- Unrelated C still cannot see either locker after publication.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; b uuid := current_setting('locker_test.b')::uuid;
begin
  if public.locker_list() is distinct from '[]'::jsonb then raise exception 'unrelated locker listed'; end if;
  begin perform public.locker_read(a); raise exception 'C read shared A'; exception when insufficient_privilege then null; end;
  begin perform public.locker_read(b); raise exception 'C read private B'; exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; cfg jsonb := current_setting('locker_test.config1')::jsonb; r jsonb;
begin
  r:=public.locker_read(a);
  if r is distinct from jsonb_build_object('id',a,'role','member','draft',cfg,'revision',1) then raise exception 'wrong snapshot or leaked private fields'; end if;
  begin update locker_private.shared_snapshots set config=cfg where locker_id=a; raise exception 'direct shared mutation allowed'; exception when insufficient_privilege then null; end;
end $$;

-- A saves v2 privately. Stale save/publish revisions are rejected.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; cfg jsonb := current_setting('locker_test.config2')::jsonb; r jsonb;
begin
  r:=public.locker_save_draft(a,cfg,1);
  if r->'draft' is distinct from cfg or r->>'revision' is distinct from '2' or r->>'sharedRevision' is distinct from '1' then raise exception 'save changed shared version'; end if;
  begin perform public.locker_save_draft(a,cfg,1); raise exception 'stale write allowed'; exception when serialization_failure then null; end;
  begin perform public.locker_publish(a,1); raise exception 'stale publish allowed'; exception when serialization_failure then null; end;
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; r jsonb;
begin
  r:=public.locker_read(a);
  if r->'draft' is distinct from current_setting('locker_test.config1')::jsonb or r->>'revision' is distinct from '1' then raise exception 'private v2 exposed'; end if;
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select public.locker_publish(current_setting('locker_test.a')::uuid,2);
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; r jsonb;
begin
  r:=public.locker_read(a);
  if r->'draft' is distinct from current_setting('locker_test.config2')::jsonb or r->>'revision' is distinct from '2' then raise exception 'published v2 missing'; end if;
end $$;

select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select public.locker_remove_member(current_setting('locker_test.a')::uuid,'10000000-0000-4000-8000-000000000002');
-- B reuses the same JWT identity and known locker UUID. Membership is checked anew.
select set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":false}',true);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
do $$
declare a uuid := current_setting('locker_test.a')::uuid; b uuid := current_setting('locker_test.b')::uuid;
begin
  begin perform public.locker_read(a); raise exception 'removed member read allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_publish(a,2); raise exception 'removed member publish allowed'; exception when insufficient_privilege then null; end;
  if public.locker_list() is distinct from jsonb_build_array(jsonb_build_object('id',b,'role','owner','hasShared',false)) then raise exception 'removed membership still listed'; end if;
end $$;
reset role;
rollback;
