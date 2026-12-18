-- Synthetic roles and text in a disposable PostgreSQL database. Always roll back.
begin;
insert into auth.users(id, aud, role) values
  ('10000000-0000-4000-8000-000000000051','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000052','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000053','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000054','authenticated','authenticated');

do $$
declare rpc text; relation regclass; caller text;
begin
  foreach rpc in array array[
    'public.locker_diary_read_draft(uuid)',
    'public.locker_diary_save_draft(uuid,text,text,bigint)',
    'public.locker_diary_publish(uuid,bigint)',
    'public.locker_diary_unpublish(uuid,bigint)',
    'public.locker_diary_read(uuid)'
  ] loop
    if has_function_privilege('anon',rpc,'EXECUTE')
      or has_function_privilege('service_role',rpc,'EXECUTE')
      or not has_function_privilege('authenticated',rpc,'EXECUTE') then
      raise exception 'unexpected diary RPC grant: %', rpc;
    end if;
  end loop;
  foreach relation in array array[
    'locker_private.diary_drafts'::regclass, 'locker_private.diary_publications'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = relation) then
      raise exception 'diary relation missing RLS';
    end if;
    foreach caller in array array['anon','authenticated','service_role'] loop
      if has_table_privilege(caller,relation,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_schema_privilege(caller,'locker_private','USAGE') then
        raise exception 'unexpected direct diary table grant';
      end if;
    end loop;
  end loop;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000051';
do $$
declare
  l uuid := public.locker_create();
  other uuid := public.locker_create();
  invite jsonb;
  cfg jsonb := '{"title":"합성 관물대","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';
begin
  perform set_config('diary_test.locker',l::text,true);
  perform set_config('diary_test.other',other::text,true);
  perform public.locker_save_draft(l,cfg,0);
  perform public.locker_publish(l,1);
  invite := public.locker_invite_create(l,'10000000-0000-4000-8000-000000000052');
  perform set_config('diary_test.invite_b',invite->>'id',true);
  perform set_config('diary_test.token_b',invite->>'token',true);
  invite := public.locker_invite_create(l,'10000000-0000-4000-8000-000000000053');
  perform set_config('diary_test.token_c',invite->>'token',true);
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
do $$ begin perform public.locker_invite_request(current_setting('diary_test.token_b')); end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000053';
do $$ begin perform public.locker_invite_request(current_setting('diary_test.token_c')); end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000051';
do $$
declare l uuid := current_setting('diary_test.locker')::uuid; draft jsonb;
begin
  perform public.locker_invite_decide(l,current_setting('diary_test.invite_b')::uuid,'approve');
  perform set_config('diary_test.owner_locker',public.locker_read(l)::text,true);
  perform set_config('diary_test.owner_index',public.locker_list()::text,true);
  if public.locker_diary_read_draft(l) is not null then raise exception 'new diary has draft'; end if;
  begin perform public.locker_diary_publish(l,0); raise exception 'empty diary published';
    exception when serialization_failure then null; end;
  begin perform public.locker_diary_save_draft(l,'   ','합성',0); raise exception 'blank title accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.locker_diary_save_draft(l,'합성',repeat('가',2001),0); raise exception 'oversize body accepted';
    exception when invalid_parameter_value then null; end;
  draft := public.locker_diary_save_draft(l,'첫 제목','첫 본문',0);
  perform set_config('diary_test.entry',draft->>'id',true);
  if draft is distinct from jsonb_build_object('id',(draft->>'id')::uuid,
    'title','첫 제목','body','첫 본문','revision',1,'version',1,'publishedRevision',null) then
    raise exception 'bad initial diary draft';
  end if;
  begin perform public.locker_diary_save_draft(l,'다른 글','합성',0); raise exception 'second diary accepted';
    exception when serialization_failure then null; end;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
do $$
declare l uuid := current_setting('diary_test.locker')::uuid;
begin
  perform set_config('diary_test.member_locker',public.locker_read(l)::text,true);
  perform set_config('diary_test.member_index',public.locker_list()::text,true);
  if public.locker_diary_read(l) is not null then raise exception 'unpublished diary exposed'; end if;
  begin perform public.locker_diary_read_draft(l); raise exception 'member read draft';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_save_draft(l,'합성','합성',1); raise exception 'member wrote draft';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_publish(l,1); raise exception 'member published';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_unpublish(l,1); raise exception 'member unpublished';
    exception when insufficient_privilege then null; end;
  begin perform body from locker_private.diary_drafts; raise exception 'direct draft read';
    exception when insufficient_privilege then null; end;
  begin perform body from locker_private.diary_publications; raise exception 'direct publication read';
    exception when insufficient_privilege then null; end;
  begin delete from locker_private.diary_publications; raise exception 'direct publication delete';
    exception when insufficient_privilege then null; end;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000051';
do $$
declare l uuid := current_setting('diary_test.locker')::uuid; draft jsonb;
begin
  draft := public.locker_diary_publish(l,1);
  if draft->'publishedRevision' is distinct from '1'::jsonb or draft->'version' is distinct from '2'::jsonb then
    raise exception 'initial publication did not advance version';
  end if;
  draft := public.locker_diary_save_draft(l,'새 제목','새 본문',2);
  if draft is distinct from jsonb_build_object('id',current_setting('diary_test.entry')::uuid,
    'title','새 제목','body','새 본문','revision',2,'version',3,'publishedRevision',1) then
    raise exception 'edit did not preserve published revision or entry ID';
  end if;
  begin perform public.locker_diary_save_draft(l,'합성','합성',2); raise exception 'stale save accepted';
    exception when serialization_failure then null; end;
  begin perform public.locker_diary_publish(l,2); raise exception 'stale publish accepted';
    exception when serialization_failure then null; end;
  begin perform public.locker_diary_unpublish(l,2); raise exception 'stale unpublish accepted';
    exception when serialization_failure then null; end;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
do $$
declare l uuid := current_setting('diary_test.locker')::uuid;
begin
  if public.locker_diary_read(l) is distinct from jsonb_build_object('title','첫 제목','body','첫 본문','revision',1) then
    raise exception 'edited draft exposed to member';
  end if;
  if public.locker_read(l) is distinct from current_setting('diary_test.member_locker')::jsonb
    or public.locker_list() is distinct from current_setting('diary_test.member_index')::jsonb then
    raise exception 'diary data affected member locker payload';
  end if;
end;
$$;

-- The pending account and a member of a different locker get identical
-- errors for published, empty unauthorized, and nonexistent lockers.
reset role;
insert into locker_private.memberships(locker_id,user_id) values
  (current_setting('diary_test.other')::uuid,'10000000-0000-4000-8000-000000000054');
set local role authenticated;
do $$
declare
  l uuid := current_setting('diary_test.locker')::uuid;
  subject text;
  target uuid;
begin
  foreach subject in array array['10000000-0000-4000-8000-000000000053','10000000-0000-4000-8000-000000000054'] loop
    perform set_config('request.jwt.claim.sub',subject,true);
    foreach target in array array[l,gen_random_uuid()] loop
      begin perform public.locker_diary_read(target); raise exception 'out-of-scope diary read';
        exception when insufficient_privilege then if sqlerrm <> 'diary unavailable' then raise; end if; end;
      begin perform public.locker_diary_read_draft(target); raise exception 'out-of-scope draft read';
        exception when insufficient_privilege then if sqlerrm <> 'diary unavailable' then raise; end if; end;
    end loop;
  end loop;
  if public.locker_diary_read(current_setting('diary_test.other')::uuid) is not null then
    raise exception 'diary was resolved under a different locker';
  end if;
  perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000053',true);
  begin perform public.locker_diary_read(current_setting('diary_test.other')::uuid);
    raise exception 'pending account read an empty unrelated locker';
  exception when insufficient_privilege then if sqlerrm <> 'diary unavailable' then raise; end if; end;
end;
$$;
set local role anon;
do $$ begin
  begin perform public.locker_diary_read(current_setting('diary_test.locker')::uuid); raise exception 'anonymous read';
    exception when insufficient_privilege then null; end;
end; $$;
set local role authenticated;
set local request.jwt.claim.sub = '';
set local request.jwt.claims = '{}';
do $$ begin
  begin perform public.locker_diary_read(current_setting('diary_test.locker')::uuid); raise exception 'missing identity read';
    exception when insufficient_privilege then null; end;
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
set local request.jwt.claims = '{"is_anonymous":true}';
do $$ begin
  begin perform public.locker_diary_read(current_setting('diary_test.locker')::uuid); raise exception 'anonymous session read';
    exception when insufficient_privilege then null; end;
end; $$;
set local request.jwt.claims = '{}';

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000051';
do $$
declare l uuid := current_setting('diary_test.locker')::uuid; draft jsonb;
begin
  draft := public.locker_diary_unpublish(l,3);
  if draft is distinct from jsonb_build_object('id',current_setting('diary_test.entry')::uuid,
    'title','새 제목','body','새 본문','revision',2,'version',4,'publishedRevision',null)
    or public.locker_diary_read_draft(l) is distinct from draft then
    raise exception 'withdrawal did not preserve draft';
  end if;
  begin perform public.locker_diary_publish(l,3); raise exception 'stale publish restored withdrawn diary';
    exception when serialization_failure then null; end;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
do $$ begin
  if public.locker_diary_read(current_setting('diary_test.locker')::uuid) is not null then
    raise exception 'withdrawn diary still visible';
  end if;
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000051';
do $$
declare l uuid := current_setting('diary_test.locker')::uuid;
begin
  perform public.locker_diary_publish(l,4);
  perform public.locker_diary_unpublish(l,5);
  -- Re-publishing the same content does not revive an old management version.
  perform public.locker_diary_publish(l,6);
  begin perform public.locker_diary_unpublish(l,5); raise exception 'old withdrawal removed a later publication';
    exception when serialization_failure then null; end;
  if public.locker_diary_read_draft(l)->'version' is distinct from '7'::jsonb then
    raise exception 'wrong version after re-publication';
  end if;
  if public.locker_read(l) is distinct from current_setting('diary_test.owner_locker')::jsonb
    or public.locker_list() is distinct from current_setting('diary_test.owner_index')::jsonb then
    raise exception 'diary data affected owner locker payload';
  end if;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
do $$ begin
  if public.locker_diary_read(current_setting('diary_test.locker')::uuid) is distinct from
    jsonb_build_object('title','새 제목','body','새 본문','revision',2) then
    raise exception 're-publication did not expose saved revision';
  end if;
end; $$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000051';
do $$ begin
  perform public.locker_remove_member(current_setting('diary_test.locker')::uuid,
    '10000000-0000-4000-8000-000000000052');
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000052';
do $$ begin
  begin perform public.locker_diary_read(current_setting('diary_test.locker')::uuid);
    raise exception 'removed member could still read with the same session identity';
  exception when insufficient_privilege then if sqlerrm <> 'diary unavailable' then raise; end if; end;
end; $$;
rollback;
