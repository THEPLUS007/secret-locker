-- Run on a disposable PostgreSQL database after L2, L3 and common letters.
-- Synthetic identities and content only. All fixtures are rolled back.
begin;

insert into auth.users(id, aud, role) values
  ('10000000-0000-4000-8000-000000000021','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000022','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000023','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000000024','authenticated','authenticated');

do $$
declare
  rpc text;
  relation regclass;
  client_role text;
begin
  foreach rpc in array array[
    'public.locker_common_letter_save_draft(uuid,uuid,text,text,bigint)',
    'public.locker_common_letter_publish(uuid,uuid,bigint)',
    'public.locker_common_letter_draft_list(uuid)',
    'public.locker_common_letter_draft_read(uuid,uuid)',
    'public.locker_common_letter_list(uuid)',
    'public.locker_common_letter_read(uuid,uuid)'
  ] loop
    if has_function_privilege('anon', rpc, 'EXECUTE')
      or has_function_privilege('service_role', rpc, 'EXECUTE')
      or not has_function_privilege('authenticated', rpc, 'EXECUTE') then
      raise exception 'unexpected common letter RPC grant: %', rpc;
    end if;
  end loop;
  foreach relation in array array[
    'locker_private.common_letter_drafts'::regclass,
    'locker_private.common_letter_publications'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = relation) then
      raise exception 'common letter relation missing RLS';
    end if;
    foreach client_role in array array['anon','authenticated','service_role'] loop
      if has_table_privilege(client_role, relation, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_schema_privilege(client_role, 'locker_private', 'USAGE') then
        raise exception 'unexpected direct common letter grant';
      end if;
    end loop;
  end loop;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000021';
do $$
declare
  l uuid := public.locker_create();
  r jsonb;
  cfg jsonb := '{"title":"합성 관물대","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';
begin
  perform set_config('common_test.locker', l::text, true);
  perform public.locker_save_draft(l, cfg, 0);
  perform public.locker_publish(l, 1);
  perform set_config('common_test.owner_read', public.locker_read(l)::text, true);
  perform set_config('common_test.owner_list', public.locker_list()::text, true);
  if public.locker_common_letter_draft_list(l) is distinct from '[]'::jsonb then
    raise exception 'new locker has drafts';
  end if;
  r := public.locker_common_letter_save_draft(l, null, '합성 초안 1', '합성 본문 1', 0);
  if (r->>'revision')::bigint is distinct from 1 then raise exception 'initial draft revision'; end if;
  perform set_config('common_test.letter', r->>'id', true);
  if public.locker_common_letter_draft_read(l, (r->>'id')::uuid) is distinct from
    jsonb_build_object('id', r->>'id', 'title', '합성 초안 1', 'body', '합성 본문 1', 'revision', 1, 'publishedRevision', null) then
    raise exception 'owner cannot reload initial draft';
  end if;
  r := public.locker_invite_create(l, '10000000-0000-4000-8000-000000000022');
  perform set_config('common_test.invite_b', r->>'id', true);
  perform set_config('common_test.token_b', r->>'token', true);
  r := public.locker_invite_create(l, '10000000-0000-4000-8000-000000000023');
  perform set_config('common_test.token_c', r->>'token', true);
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000022';
do $$ begin perform public.locker_invite_request(current_setting('common_test.token_b')); end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000023';
do $$ begin perform public.locker_invite_request(current_setting('common_test.token_c')); end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000021';
do $$
begin
  perform public.locker_invite_decide(current_setting('common_test.locker')::uuid,
    current_setting('common_test.invite_b')::uuid, 'approve');
  -- Capture normal responses after approval, before any letter publication.
  perform set_config('common_test.owner_read', public.locker_read(current_setting('common_test.locker')::uuid)::text, true);
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000022';
do $$
declare
  l uuid := current_setting('common_test.locker')::uuid;
  i uuid := current_setting('common_test.letter')::uuid;
  target uuid;
begin
  perform set_config('common_test.member_read', public.locker_read(l)::text, true);
  perform set_config('common_test.member_list', public.locker_list()::text, true);
  if public.locker_common_letter_list(l) is distinct from '[]'::jsonb then
    raise exception 'unpublished letter disclosed in list';
  end if;
  foreach target in array array[i, gen_random_uuid()] loop
    begin
      perform public.locker_common_letter_read(l, target);
      raise exception 'unpublished or missing letter disclosed';
    exception when insufficient_privilege then
      if sqlerrm <> 'common letter unavailable' then raise; end if;
    end;
  end loop;
  begin perform public.locker_common_letter_draft_list(l); raise exception 'member listed drafts';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_common_letter_draft_read(l,i); raise exception 'member read draft';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_common_letter_save_draft(l,i,'합성','합성',1); raise exception 'member edited draft';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_common_letter_publish(l,i,1); raise exception 'member published letter';
    exception when insufficient_privilege then null; end;
  begin perform title from locker_private.common_letter_drafts; raise exception 'draft table directly readable';
    exception when insufficient_privilege then null; end;
  begin perform body from locker_private.common_letter_publications; raise exception 'publication table directly readable';
    exception when insufficient_privilege then null; end;
  begin update locker_private.common_letter_publications set title='합성'; raise exception 'publication directly writable';
    exception when insufficient_privilege then null; end;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000021';
do $$
declare
  l uuid := current_setting('common_test.locker')::uuid;
  i uuid := current_setting('common_test.letter')::uuid;
  other uuid := public.locker_create();
begin
  begin perform public.locker_common_letter_save_draft(l,null,'   ','합성',0); raise exception 'blank input accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.locker_common_letter_save_draft(l,null,'합성',repeat('가',12001),0); raise exception 'long input accepted';
    exception when invalid_parameter_value then null; end;
  begin perform public.locker_common_letter_publish(other,i,1); raise exception 'cross-locker publish';
    exception when insufficient_privilege then null; end;
  if public.locker_common_letter_publish(l,i,1) is distinct from jsonb_build_object('id',i,'revision',1) then
    raise exception 'initial publish result';
  end if;
  if public.locker_common_letter_save_draft(l,i,'합성 초안 2','합성 본문 2',1) is distinct from
    jsonb_build_object('id',i,'revision',2) then raise exception 'owner edit did not advance revision'; end if;
  begin perform public.locker_common_letter_save_draft(l,i,'합성','합성',1); raise exception 'stale save accepted';
    exception when serialization_failure then null; end;
  begin perform public.locker_common_letter_publish(l,i,1); raise exception 'stale publish accepted';
    exception when serialization_failure then null; end;
  if public.locker_common_letter_draft_list(l) is distinct from jsonb_build_array(
    jsonb_build_object('id',i,'title','합성 초안 2','revision',2,'publishedRevision',1)) then
    raise exception 'owner draft index is incorrect';
  end if;
  if public.locker_read(l) is distinct from current_setting('common_test.owner_read')::jsonb then
    raise exception 'owner locker payload changed from letter changes';
  end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000022';
do $$
declare
  l uuid := current_setting('common_test.locker')::uuid;
  i uuid := current_setting('common_test.letter')::uuid;
begin
  if public.locker_common_letter_list(l) is distinct from
    jsonb_build_array(jsonb_build_object('id',i,'title','합성 초안 1','revision',1)) then
    raise exception 'member list disclosed draft metadata or returned wrong version';
  end if;
  if public.locker_common_letter_read(l,i) is distinct from
    jsonb_build_object('id',i,'title','합성 초안 1','body','합성 본문 1','revision',1) then
    raise exception 'member body disclosed draft or returned wrong version';
  end if;
  if public.locker_read(l) is distinct from current_setting('common_test.member_read')::jsonb
    or public.locker_list() is distinct from current_setting('common_test.member_list')::jsonb then
    raise exception 'member locker payload changed from letter changes';
  end if;
end;
$$;

-- A pending recipient and a user in another group both get the same absence.
reset role;
insert into locker_private.lockers(id,owner_id) values
  ('20000000-0000-4000-8000-000000000024','10000000-0000-4000-8000-000000000021');
insert into locker_private.memberships(locker_id,user_id) values
  ('20000000-0000-4000-8000-000000000024','10000000-0000-4000-8000-000000000024');
set local role authenticated;
do $$
declare
  l uuid := current_setting('common_test.locker')::uuid;
  i uuid := current_setting('common_test.letter')::uuid;
  subject text;
  target uuid;
begin
  foreach subject in array array['10000000-0000-4000-8000-000000000023','10000000-0000-4000-8000-000000000024'] loop
    perform set_config('request.jwt.claim.sub', subject, true);
    foreach target in array array[l, gen_random_uuid()] loop
      begin
        perform public.locker_common_letter_list(target);
        raise exception 'unauthorized list allowed';
      exception when insufficient_privilege then
        if sqlerrm <> 'common letter unavailable' then raise; end if;
      end;
    end loop;
    foreach target in array array[i, gen_random_uuid()] loop
      begin
        perform public.locker_common_letter_read(l,target);
        raise exception 'unauthorized read allowed';
      exception when insufficient_privilege then
        if sqlerrm <> 'common letter unavailable' then raise; end if;
      end;
    end loop;
  end loop;
  if public.locker_common_letter_list('20000000-0000-4000-8000-000000000024') is distinct from '[]'::jsonb then
    raise exception 'authorized empty list unavailable';
  end if;
  begin
    perform public.locker_common_letter_read('20000000-0000-4000-8000-000000000024',i);
    raise exception 'letter resolved under wrong locker';
  exception when insufficient_privilege then
    if sqlerrm <> 'common letter unavailable' then raise; end if;
  end;
end;
$$;

set local role anon;
do $$
declare l uuid := current_setting('common_test.locker')::uuid; i uuid := current_setting('common_test.letter')::uuid;
begin
  begin perform public.locker_common_letter_list(l); raise exception 'anonymous list allowed';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_common_letter_read(l,i); raise exception 'anonymous read allowed';
    exception when insufficient_privilege then null; end;
  begin perform body from locker_private.common_letter_publications; raise exception 'anonymous direct read allowed';
    exception when insufficient_privilege then null; end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000022';
set local request.jwt.claims = '{"is_anonymous":true}';
do $$
declare l uuid := current_setting('common_test.locker')::uuid; i uuid := current_setting('common_test.letter')::uuid;
begin
  begin perform public.locker_common_letter_list(l); raise exception 'anonymous-auth list allowed';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_common_letter_read(l,i); raise exception 'anonymous-auth read allowed';
    exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claims = '{}';

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000021';
do $$
begin
  perform public.locker_common_letter_publish(current_setting('common_test.locker')::uuid,
    current_setting('common_test.letter')::uuid, 2);
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000022';
do $$
declare l uuid := current_setting('common_test.locker')::uuid; i uuid := current_setting('common_test.letter')::uuid;
begin
  if public.locker_common_letter_read(l,i) is distinct from
    jsonb_build_object('id',i,'title','합성 초안 2','body','합성 본문 2','revision',2) then
    raise exception 'explicit republish did not expose new version';
  end if;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000021';
do $$
begin
  perform public.locker_remove_member(current_setting('common_test.locker')::uuid,
    '10000000-0000-4000-8000-000000000022');
end;
$$;
-- Reuse the earlier member identity in this same database session.
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000022';
do $$
declare l uuid := current_setting('common_test.locker')::uuid; i uuid := current_setting('common_test.letter')::uuid;
begin
  begin perform public.locker_common_letter_list(l); raise exception 'removed member listed letters';
    exception when insufficient_privilege then if sqlerrm <> 'common letter unavailable' then raise; end if; end;
  begin perform public.locker_common_letter_read(l,i); raise exception 'removed member read letter';
    exception when insufficient_privilege then if sqlerrm <> 'common letter unavailable' then raise; end if; end;
end;
$$;
rollback;
