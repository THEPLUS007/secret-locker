-- Synthetic accounts and text in a disposable PostgreSQL database.
begin;
insert into auth.users(id,aud,role) values
  ('10000000-0000-4000-8000-000000000061','authenticated','authenticated'), -- owner
  ('10000000-0000-4000-8000-000000000062','authenticated','authenticated'), -- writer
  ('10000000-0000-4000-8000-000000000063','authenticated','authenticated'), -- peer
  ('10000000-0000-4000-8000-000000000064','authenticated','authenticated'), -- pending
  ('10000000-0000-4000-8000-000000000065','authenticated','authenticated'); -- other locker

do $$
declare rpc text; relation regclass; caller text;
begin
  foreach rpc in array array[
    'public.locker_guestbook_submit(uuid,uuid,text,text)',
    'public.locker_guestbook_list(uuid,timestamptz,uuid)',
    'public.locker_guestbook_read(uuid,uuid)',
    'public.locker_guestbook_delete(uuid,uuid)'
  ] loop
    if has_function_privilege('anon',rpc,'EXECUTE')
      or has_function_privilege('service_role',rpc,'EXECUTE')
      or not has_function_privilege('authenticated',rpc,'EXECUTE') then
      raise exception 'unexpected guestbook RPC grant: %', rpc;
    end if;
  end loop;
  foreach relation in array array[
    'locker_private.guestbook_entries'::regclass, 'locker_private.guestbook_receipts'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid=relation) then raise exception 'guestbook RLS disabled'; end if;
    foreach caller in array array['anon','authenticated','service_role'] loop
      if has_schema_privilege(caller,'locker_private','USAGE') or
        has_table_privilege(caller,relation,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') then
        raise exception 'direct guestbook grant';
      end if;
    end loop;
  end loop;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000061';
do $$
declare
  l uuid := public.locker_create();
  other uuid := public.locker_create();
  code text;
  invite jsonb;
  cfg jsonb := '{"title":"합성 관물대","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';
begin
  perform set_config('guest_test.locker',l::text,true);
  perform set_config('guest_test.other',other::text,true);
  perform public.locker_save_draft(l,cfg,0);
  perform public.locker_publish(l,1);
  foreach code in array array['62','63','64'] loop
    invite := public.locker_invite_create(l,('10000000-0000-4000-8000-0000000000'||code)::uuid);
    perform set_config('guest_test.invite_'||code,invite->>'id',true);
    perform set_config('guest_test.token_'||code,invite->>'token',true);
  end loop;
end;
$$;
do $$
declare code text;
begin
  foreach code in array array['62','63','64'] loop
    perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-0000000000'||code,true);
    perform public.locker_invite_request(current_setting('guest_test.token_'||code));
  end loop;
end;
$$;
reset role;
insert into locker_private.memberships(locker_id,user_id)
values (current_setting('guest_test.other')::uuid,'10000000-0000-4000-8000-000000000065');
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000061';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid;
begin
  perform public.locker_invite_decide(l,current_setting('guest_test.invite_62')::uuid,'approve');
  perform public.locker_invite_decide(l,current_setting('guest_test.invite_63')::uuid,'approve');
  perform set_config('guest_test.owner_locker',public.locker_read(l)::text,true);
  perform set_config('guest_test.owner_index',public.locker_list()::text,true);
  if public.locker_guestbook_list(l) is distinct from '[]'::jsonb then raise exception 'owner list initially nonempty'; end if;
  begin perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성');
    raise exception 'non-member owner wrote an entry'; exception when insufficient_privilege then null; end;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000062';
do $$
declare
  l uuid := current_setting('guest_test.locker')::uuid;
  request uuid := '20000000-0000-4000-8000-000000000061';
  bad_body text;
begin
  perform set_config('guest_test.member_locker',public.locker_read(l)::text,true);
  perform set_config('guest_test.member_index',public.locker_list()::text,true);
  foreach bad_body in array array[null,'','  ',repeat('가',81),E'첫째\n둘째',E'첫째\r둘째',U&'첫째\2028둘째'] loop
    begin perform public.locker_guestbook_submit(l,gen_random_uuid(),bad_body);
      raise exception 'invalid guestbook body accepted'; exception when invalid_parameter_value then null; end;
  end loop;
  begin perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성','public');
    raise exception 'invalid visibility accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성',null);
    raise exception 'null visibility accepted'; exception when invalid_parameter_value then null; end;
  begin perform public.locker_guestbook_submit(l,null,'합성');
    raise exception 'missing request id accepted'; exception when invalid_parameter_value then null; end;
  begin perform body from locker_private.guestbook_entries; raise exception 'direct entry read';
    exception when insufficient_privilege then null; end;
  begin perform author_id from locker_private.guestbook_receipts; raise exception 'direct receipt read';
    exception when insufficient_privilege then null; end;
  begin delete from locker_private.guestbook_entries; raise exception 'direct entry delete';
    exception when insufficient_privilege then null; end;
  if public.locker_guestbook_submit(l,request,'  주인 전용 합성  ') is distinct from '{"ok":true}'::jsonb
    or public.locker_guestbook_submit(l,request,'주인 전용 합성') is distinct from '{"ok":true}'::jsonb
    or public.locker_guestbook_submit(l,request,'공개로 바꾸기 시도','group') is distinct from '{"ok":true}'::jsonb then
    raise exception 'submission or retry returned more than acknowledgment';
  end if;
  if public.locker_guestbook_list(l) is distinct from '[]'::jsonb then
    raise exception 'writer discovered owner-only entry in list';
  end if;
  if public.locker_guestbook_submit(l,'20000000-0000-4000-8000-000000000062',repeat('가',80),'group')
    is distinct from '{"ok":true}'::jsonb then raise exception 'explicit group submission failed'; end if;
  if public.locker_read(l) is distinct from current_setting('guest_test.member_locker')::jsonb
    or public.locker_list() is distinct from current_setting('guest_test.member_index')::jsonb then
    raise exception 'guestbook changed member locker payload';
  end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000061';
do $$
declare
  l uuid := current_setting('guest_test.locker')::uuid;
  entries jsonb := public.locker_guestbook_list(l);
  entry jsonb;
begin
  if jsonb_array_length(entries) <> 2 then raise exception 'retry created a duplicate or exposed a visibility change'; end if;
  for entry in select value from jsonb_array_elements(entries) loop
    if entry - array['id','body','visibility','createdAt','authorName'] <> '{}'::jsonb
      or not (entry ?& array['id','body','visibility','createdAt','authorName'])
      or entry->>'authorName' not in ('기존 작성자','그룹원')
      or public.locker_guestbook_read(l,(entry->>'id')::uuid) is distinct from entry then
      raise exception 'owner entry response contains unexpected fields';
    end if;
    if entry->>'visibility' = 'owner' then
      if entry->>'body' <> '주인 전용 합성' then raise exception 'owner-only entry changed or was not trimmed'; end if;
      perform set_config('guest_test.private_id',entry->>'id',true);
    elsif entry->>'visibility' = 'group' then
      if entry->>'body' <> repeat('가',80) then raise exception 'public body incorrect'; end if;
      perform set_config('guest_test.public_id',entry->>'id',true);
    end if;
  end loop;
  if public.locker_read(l) is distinct from current_setting('guest_test.owner_locker')::jsonb
    or public.locker_list() is distinct from current_setting('guest_test.owner_index')::jsonb then
    raise exception 'guestbook changed owner locker payload';
  end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000062';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid; who text; candidate uuid; pub jsonb;
begin
  foreach who in array array['63'] loop
    perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-0000000000'||who,true);
    pub := public.locker_guestbook_read(l,current_setting('guest_test.public_id')::uuid);
    if pub->>'visibility' is distinct from 'group' or pub->>'body' is distinct from repeat('가',80)
      or public.locker_guestbook_list(l) is distinct from jsonb_build_array(pub) then
      raise exception 'approved member fetched hidden entry or missed group entry';
    end if;
    foreach candidate in array array[current_setting('guest_test.private_id')::uuid,gen_random_uuid()] loop
      begin perform public.locker_guestbook_read(l,candidate); raise exception 'owner-only or missing entry exposed';
        exception when insufficient_privilege then if sqlerrm <> 'guestbook unavailable' then raise; end if; end;
    end loop;
    begin perform public.locker_guestbook_delete(l,current_setting('guest_test.public_id')::uuid);
      raise exception 'member deleted entry'; exception when insufficient_privilege then null; end;
  end loop;
end;
$$;

do $$
declare l uuid := current_setting('guest_test.locker')::uuid; who text; candidate uuid;
begin
  foreach who in array array['64','65'] loop
    perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-0000000000'||who,true);
    foreach candidate in array array[l,gen_random_uuid()] loop
      begin perform public.locker_guestbook_list(candidate); raise exception 'out-of-scope list';
        exception when insufficient_privilege then if sqlerrm <> 'guestbook unavailable' then raise; end if; end;
      begin perform public.locker_guestbook_submit(candidate,gen_random_uuid(),'합성','group');
        raise exception 'out-of-scope submission';
        exception when insufficient_privilege then if sqlerrm <> 'guestbook unavailable' then raise; end if; end;
    end loop;
    foreach candidate in array array[current_setting('guest_test.private_id')::uuid,
      current_setting('guest_test.public_id')::uuid,gen_random_uuid()] loop
      begin perform public.locker_guestbook_read(l,candidate); raise exception 'out-of-scope detail';
        exception when insufficient_privilege then if sqlerrm <> 'guestbook unavailable' then raise; end if; end;
    end loop;
  end loop;
  if public.locker_guestbook_list(current_setting('guest_test.other')::uuid) is distinct from '[]'::jsonb then
    raise exception 'cross-locker data in authorized empty list';
  end if;
  begin perform public.locker_guestbook_read(current_setting('guest_test.other')::uuid,current_setting('guest_test.public_id')::uuid);
    raise exception 'cross-locker detail resolved'; exception when insufficient_privilege then null; end;
end;
$$;

set local role anon;
do $$
declare l uuid := current_setting('guest_test.locker')::uuid;
begin
  begin perform public.locker_guestbook_list(l); raise exception 'anon listed';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_guestbook_read(l,current_setting('guest_test.public_id')::uuid); raise exception 'anon read';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성'); raise exception 'anon submitted';
    exception when insufficient_privilege then null; end;
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000062';
set local request.jwt.claims = '{"is_anonymous":true}';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid;
begin
  begin perform public.locker_guestbook_list(l); raise exception 'anonymous session listed';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_guestbook_read(l,current_setting('guest_test.public_id')::uuid); raise exception 'anonymous session read';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성'); raise exception 'anonymous session submitted';
    exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claims = '{}';

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000061';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid; i uuid := current_setting('guest_test.private_id')::uuid;
begin
  if public.locker_guestbook_delete(l,i) is distinct from '{"ok":true}'::jsonb then raise exception 'owner deletion failed'; end if;
  if jsonb_array_length(public.locker_guestbook_list(l)) <> 1 then raise exception 'deleted entry still listed'; end if;
  begin perform public.locker_guestbook_read(l,i); raise exception 'deleted detail readable by owner';
    exception when insufficient_privilege then if sqlerrm <> 'guestbook unavailable' then raise; end if; end;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000062';
do $$
begin
  perform public.locker_guestbook_submit(current_setting('guest_test.locker')::uuid,
    '20000000-0000-4000-8000-000000000061','삭제된 글 재시도','group');
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000061';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid;
begin
  if jsonb_array_length(public.locker_guestbook_list(l)) <> 1 then raise exception 'retry resurrected deleted entry'; end if;
  perform public.locker_remove_member(l,'10000000-0000-4000-8000-000000000062');
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000062';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid; candidate uuid;
begin
  begin perform public.locker_guestbook_list(l); raise exception 'removed writer listed using old identity';
    exception when insufficient_privilege then null; end;
  foreach candidate in array array[current_setting('guest_test.public_id')::uuid,current_setting('guest_test.private_id')::uuid] loop
    begin perform public.locker_guestbook_read(l,candidate); raise exception 'removed writer read using old identity';
      exception when insufficient_privilege then null; end;
  end loop;
  begin perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성'); raise exception 'removed writer submitted';
    exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000063';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid; cursor_row jsonb; first_page jsonb; next_page jsonb;
begin
  if public.locker_guestbook_read(l,current_setting('guest_test.public_id')::uuid)->>'body' is distinct from repeat('가',80) then
    raise exception 'group post disappeared when author was removed';
  end if;
  perform set_config('guest_test.public_time',public.locker_guestbook_read(l,current_setting('guest_test.public_id')::uuid)->>'createdAt',true);
  -- Another writer may reuse the same request ID; it is scoped by server identity.
  perform public.locker_guestbook_submit(l,'20000000-0000-4000-8000-000000000062','합성 새 작성자','group');
  for n in 1..31 loop
    perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성 공개 '||n,'group');
    perform public.locker_guestbook_submit(l,gen_random_uuid(),'합성 전용 '||n);
  end loop;
  first_page := public.locker_guestbook_list(l);
  cursor_row := first_page->29;
  next_page := public.locker_guestbook_list(l,(cursor_row->>'createdAt')::timestamptz,(cursor_row->>'id')::uuid);
  if jsonb_array_length(first_page) <> 30 or jsonb_array_length(next_page) <> 3
    or exists (select from jsonb_array_elements(first_page||next_page) e where e->>'visibility' <> 'group')
    or (select count(distinct e->>'id') from jsonb_array_elements(first_page||next_page) e) <> 33 then
    raise exception 'pagination counted hidden entries or duplicated public entries';
  end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000061';
do $$ begin
  perform public.locker_guestbook_delete(current_setting('guest_test.locker')::uuid,current_setting('guest_test.public_id')::uuid);
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000063';
do $$
declare l uuid := current_setting('guest_test.locker')::uuid; i uuid := current_setting('guest_test.public_id')::uuid;
begin
  if exists(select from jsonb_array_elements(public.locker_guestbook_list(l,
    current_setting('guest_test.public_time')::timestamptz + interval '1 microsecond',
    'ffffffff-ffff-ffff-ffff-ffffffffffff')) e where e->>'id'=i::text) then
    raise exception 'deleted group entry listed';
  end if;
  begin perform public.locker_guestbook_read(l,i); raise exception 'deleted group entry readable';
    exception when insufficient_privilege then if sqlerrm <> 'guestbook unavailable' then raise; end if; end;
end;
$$;
rollback;
