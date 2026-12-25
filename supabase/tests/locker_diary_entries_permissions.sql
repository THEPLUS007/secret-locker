-- Synthetic identities and content in the disposable PostgreSQL database.
begin;
insert into auth.users(id,aud,role) values
  ('11000000-0000-4000-8000-000000000051','authenticated','authenticated'),
  ('11000000-0000-4000-8000-000000000052','authenticated','authenticated'),
  ('11000000-0000-4000-8000-000000000053','authenticated','authenticated');

do $$
declare rpc text;
begin
  foreach rpc in array array[
    'public.locker_diary_list_drafts(uuid)',
    'public.locker_diary_list_shared(uuid)',
    'public.locker_diary_save_entry(uuid,uuid,date,text,text,bigint)',
    'public.locker_diary_publish_entry(uuid,uuid,bigint)',
    'public.locker_diary_unpublish_entry(uuid,uuid,bigint)',
    'public.locker_diary_delete_entry(uuid,uuid,bigint)'
  ] loop
    if has_function_privilege('anon',rpc,'EXECUTE')
      or has_function_privilege('service_role',rpc,'EXECUTE')
      or not has_function_privilege('authenticated',rpc,'EXECUTE') then
      raise exception 'unexpected diary entry RPC grant: %',rpc;
    end if;
  end loop;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000051';
do $$
declare
  locker_id uuid := public.locker_create();
  first_entry jsonb;
  second_entry jsonb;
  config jsonb := '{"title":"합성 관물대","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';
begin
  perform set_config('entries_test.locker',locker_id::text,true);
  perform public.locker_save_draft(locker_id,config,0);
  perform public.locker_publish(locker_id,1);
  first_entry:=public.locker_diary_save_entry(locker_id,null,'2026-12-20','첫 기록','첫 본문',0);
  second_entry:=public.locker_diary_save_entry(locker_id,null,'2026-12-21','둘째 기록','둘째 본문',0);
  perform set_config('entries_test.first',first_entry->>'id',true);
  perform set_config('entries_test.second',second_entry->>'id',true);
  if jsonb_array_length(public.locker_diary_list_drafts(locker_id))<>2 then
    raise exception 'owner diary list did not return both dated entries';
  end if;
  if exists(select 1 from jsonb_array_elements(public.locker_diary_list_drafts(locker_id)) as entries(value)
    where (value->>'dateIsMigrationDate')::boolean) then
    raise exception 'new diary entries were marked with an inferred historical date';
  end if;
  begin
    perform public.locker_diary_save_entry(locker_id,null,'2026-12-20','중복','중복 본문',0);
    raise exception 'duplicate date accepted';
  exception when invalid_parameter_value then null; end;
  first_entry:=public.locker_diary_publish_entry(locker_id,(first_entry->>'id')::uuid,1);
  if first_entry->>'publishedRevision'<>'1' or first_entry->>'version'<>'2' then
    raise exception 'publish did not version the entry';
  end if;
end;
$$;

reset role;
insert into locker_private.memberships(locker_id,user_id) values
  (current_setting('entries_test.locker')::uuid,'11000000-0000-4000-8000-000000000052');
do $$
begin
  if not exists(select 1 from locker_private.memberships
    where locker_id=current_setting('entries_test.locker')::uuid
      and user_id='11000000-0000-4000-8000-000000000052') then
    raise exception 'synthetic member membership was not seeded';
  end if;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000052';
do $$
declare locker_id uuid := current_setting('entries_test.locker')::uuid; shared jsonb;
begin
  if auth.uid()<>'11000000-0000-4000-8000-000000000052'::uuid then
    raise exception 'synthetic member identity was not set: %',auth.uid();
  end if;
  shared:=public.locker_diary_list_shared(locker_id);
  if jsonb_array_length(shared)<>1 or shared->0->>'title'<>'첫 기록'
    or shared->0->>'body'<>'첫 본문'
    or (shared->0->>'dateIsMigrationDate')::boolean then
    raise exception 'member did not receive only the published entry snapshot';
  end if;
  begin perform public.locker_diary_list_drafts(locker_id); raise exception 'member listed drafts';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_save_entry(locker_id,null,'2026-12-22','침입','침입',0);
    raise exception 'member created a diary entry';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_publish_entry(locker_id,
    current_setting('entries_test.first')::uuid,1);
    raise exception 'member published a diary entry';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_unpublish_entry(locker_id,
    current_setting('entries_test.first')::uuid,2);
    raise exception 'member unpublished a diary entry';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_delete_entry(locker_id,
    current_setting('entries_test.first')::uuid,2);
    raise exception 'member deleted a diary entry';
    exception when insufficient_privilege then null; end;
end;
$$;

set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000053';
do $$ begin
  begin perform public.locker_diary_list_shared(current_setting('entries_test.locker')::uuid);
    raise exception 'outsider read shared diaries';
    exception when insufficient_privilege then null; end;
end; $$;

set local request.jwt.claim.sub = '11000000-0000-4000-8000-000000000051';
do $$
declare
  locker_id uuid := current_setting('entries_test.locker')::uuid;
  entry jsonb;
  second_entry jsonb;
begin
  entry:=public.locker_diary_save_entry(locker_id,
    current_setting('entries_test.first')::uuid,'2026-12-20','수정된 제목','수정 본문',2);
  if entry->>'revision'<>'2' or entry->>'publishedRevision'<>'1'
    or (entry->>'dateIsMigrationDate')::boolean then
    raise exception 'editing a draft changed the published snapshot';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000052',true);
  if public.locker_diary_list_shared(locker_id)->0->>'title'<>'첫 기록'
    or public.locker_diary_list_shared(locker_id)->0->>'date'<>'2026-12-20' then
    raise exception 'member publication changed when owner edited draft';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000051',true);
  begin perform public.locker_diary_save_entry(locker_id,
    current_setting('entries_test.first')::uuid,'2026-12-21','중복 날짜','본문',3);
    raise exception 'entry moved to an occupied date';
    exception when invalid_parameter_value then null; end;
  entry:=public.locker_diary_save_entry(locker_id,
    current_setting('entries_test.first')::uuid,'2026-12-22','수정된 제목','수정 본문',3);
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000052',true);
  if public.locker_diary_list_shared(locker_id)->0->>'title'<>'첫 기록'
    or public.locker_diary_list_shared(locker_id)->0->>'date'<>'2026-12-20'
    or public.locker_diary_list_shared(locker_id)->0->>'body'<>'첫 본문' then
    raise exception 'draft date edit changed the published snapshot';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000051',true);
  second_entry:=public.locker_diary_save_entry(locker_id,
    current_setting('entries_test.second')::uuid,'2026-12-20','둘째 기록','둘째 본문',1);
  if second_entry->>'version'<>'2' then raise exception 'second entry date was not updated'; end if;
  begin
    perform public.locker_diary_publish_entry(locker_id,
      current_setting('entries_test.second')::uuid,2);
    raise exception 'duplicate publication date accepted';
  exception when invalid_parameter_value then
    if sqlerrm<>'diary publication date already exists' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000052',true);
  if jsonb_array_length(public.locker_diary_list_shared(locker_id))<>1
    or public.locker_diary_list_shared(locker_id)->0->>'title'<>'첫 기록'
    or public.locker_diary_list_shared(locker_id)->0->>'date'<>'2026-12-20'
    or public.locker_diary_list_shared(locker_id)->0->>'body'<>'첫 본문' then
    raise exception 'date collision changed or hid the existing publication';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000051',true);
  entry:=public.locker_diary_unpublish_entry(locker_id,
    current_setting('entries_test.first')::uuid,4);
  if entry->>'publishedRevision' is not null then
    raise exception 'unpublish retained the first public snapshot';
  end if;
  entry:=public.locker_diary_publish_entry(locker_id,
    current_setting('entries_test.second')::uuid,2);
  if entry->>'version'<>'3' then raise exception 'second entry did not republish'; end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000052',true);
  if jsonb_array_length(public.locker_diary_list_shared(locker_id))<>1
    or public.locker_diary_list_shared(locker_id)->0->>'title'<>'둘째 기록'
    or public.locker_diary_list_shared(locker_id)->0->>'date'<>'2026-12-20'
    or public.locker_diary_list_shared(locker_id)->0->>'body'<>'둘째 본문' then
    raise exception 'publication did not succeed after resolving date collision';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000051',true);
  entry:=public.locker_diary_unpublish_entry(locker_id,
    current_setting('entries_test.second')::uuid,3);
  if entry->>'publishedRevision' is not null then
    raise exception 'second publication could not be withdrawn';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000052',true);
  if jsonb_array_length(public.locker_diary_list_shared(locker_id))<>0 then
    raise exception 'withdrawn entry remained visible';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000051',true);
  entry:=public.locker_diary_delete_entry(locker_id,
    current_setting('entries_test.second')::uuid,4);
  if entry->>'deleted'<>'true' then raise exception 'entry deletion did not succeed'; end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000052',true);
  if jsonb_array_length(public.locker_diary_list_shared(locker_id))<>0 then
    raise exception 'deleting entry did not cascade its publication';
  end if;
  perform set_config('request.jwt.claim.sub','11000000-0000-4000-8000-000000000051',true);
  begin perform public.locker_diary_save_entry(locker_id,
    current_setting('entries_test.first')::uuid,'2026-12-20','stale','stale',2);
    raise exception 'stale version write accepted';
    exception when serialization_failure then null; end;
end;
$$;
rollback;
