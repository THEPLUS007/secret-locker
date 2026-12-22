-- Disposable local PostgreSQL only, after L2, L3 and both letter migrations.
begin;
insert into auth.users(id,aud,role) values
 ('10000000-0000-4000-8000-000000000031','authenticated','authenticated'), -- Owner
 ('10000000-0000-4000-8000-000000000032','authenticated','authenticated'), -- First recipient
 ('10000000-0000-4000-8000-000000000033','authenticated','authenticated'), -- Second recipient
 ('10000000-0000-4000-8000-000000000034','authenticated','authenticated'), -- Pending
 ('10000000-0000-4000-8000-000000000035','authenticated','authenticated'); -- Other group

do $$
declare rpc text; rel regclass; caller text;
begin
  foreach rpc in array array[
    'public.locker_personal_letter_save_draft(uuid,uuid,uuid,text,text,bigint)',
    'public.locker_personal_letter_publish(uuid,uuid,bigint)',
    'public.locker_personal_letter_draft_list(uuid)',
    'public.locker_personal_letter_draft_read(uuid,uuid)',
    'public.locker_personal_letter_draft_list_status(uuid)',
    'public.locker_personal_letter_draft_read_status(uuid,uuid)',
    'public.locker_personal_letter_delete(uuid,uuid,bigint)',
    'public.locker_personal_letter_list(uuid)',
    'public.locker_personal_letter_read(uuid,uuid)'
  ] loop
    if has_function_privilege('anon',rpc,'EXECUTE') or has_function_privilege('service_role',rpc,'EXECUTE')
      or not has_function_privilege('authenticated',rpc,'EXECUTE') then
      raise exception 'unexpected personal-letter RPC grant: %', rpc;
    end if;
  end loop;
  foreach rel in array array['locker_private.personal_letter_drafts'::regclass,
    'locker_private.personal_letter_publications'::regclass] loop
    if not (select relrowsecurity from pg_class where oid=rel) then raise exception 'missing RLS'; end if;
    foreach caller in array array['anon','authenticated','service_role'] loop
      if has_table_privilege(caller,rel,'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_schema_privilege(caller,'locker_private','USAGE') then raise exception 'direct grant'; end if;
    end loop;
  end loop;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare
  l uuid := public.locker_create();
  other uuid := public.locker_create();
  recipient uuid;
  invitation jsonb;
  common jsonb;
  cfg jsonb := '{"title":"합성 관물대","albumTitle":"가상 표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';
begin
  perform set_config('personal_test.locker',l::text,true);
  perform set_config('personal_test.other',other::text,true);
  perform public.locker_save_draft(l,cfg,0);
  perform public.locker_publish(l,1);
  common := public.locker_common_letter_save_draft(l,null,'공통 제목','공통 본문',0);
  perform set_config('personal_test.common',common->>'id',true);
  perform public.locker_common_letter_publish(l,(common->>'id')::uuid,1);
  foreach recipient in array array[
    '10000000-0000-4000-8000-000000000032'::uuid,
    '10000000-0000-4000-8000-000000000033'::uuid,
    '10000000-0000-4000-8000-000000000034'::uuid
  ] loop
    invitation := public.locker_invite_create(l,recipient);
    perform set_config('personal_test.invite_'||right(recipient::text,2),invitation->>'id',true);
    perform set_config('personal_test.token_'||right(recipient::text,2),invitation->>'token',true);
  end loop;
end;
$$;
do $$
declare suffix text;
begin
  foreach suffix in array array['32','33','34'] loop
    perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-0000000000'||suffix,true);
    perform public.locker_invite_request(current_setting('personal_test.token_'||suffix));
  end loop;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare
  l uuid := current_setting('personal_test.locker')::uuid;
  b uuid := '10000000-0000-4000-8000-000000000032';
  blocked uuid;
  draft jsonb;
begin
  perform public.locker_invite_decide(l,current_setting('personal_test.invite_32')::uuid,'approve');
  perform public.locker_invite_decide(l,current_setting('personal_test.invite_33')::uuid,'approve');
  perform set_config('personal_test.owner_locker',public.locker_read(l)::text,true);
  foreach blocked in array array[
    '10000000-0000-4000-8000-000000000031'::uuid,
    '10000000-0000-4000-8000-000000000034'::uuid,
    '10000000-0000-4000-8000-000000000035'::uuid
  ] loop
    begin perform public.locker_personal_letter_save_draft(l,null,blocked,'합성','합성',0);
      raise exception 'accepted ineligible recipient';
    exception when insufficient_privilege then null; end;
  end loop;
  draft := public.locker_personal_letter_save_draft(l,null,b,'첫 제목','첫 본문',0);
  perform set_config('personal_test.letter',draft->>'id',true);
  if public.locker_personal_letter_draft_read(l,(draft->>'id')::uuid) is distinct from jsonb_build_object(
    'id',draft->>'id','title','첫 제목','body','첫 본문','revision',1,
    'publishedRevision',null,'recipientId',b,'recipientActive',true) then raise exception 'bad owner draft'; end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000032';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  perform set_config('personal_test.member_locker',public.locker_read(l)::text,true);
  perform set_config('personal_test.member_index',public.locker_list()::text,true);
  if public.locker_common_letter_read(l,current_setting('personal_test.common')::uuid)->>'body'
    is distinct from '공통 본문' then raise exception 'new member cannot read common publication'; end if;
  if public.locker_personal_letter_list(l) is distinct from '[]'::jsonb then raise exception 'draft listed'; end if;
  begin perform public.locker_personal_letter_read(l,i); raise exception 'draft read allowed';
    exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
  begin perform public.locker_personal_letter_draft_list(l); raise exception 'member listed drafts';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_draft_read(l,i); raise exception 'member read draft';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_save_draft(l,i,'10000000-0000-4000-8000-000000000032','가상','가상',1);
    raise exception 'member wrote draft'; exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_publish(l,i,1); raise exception 'member published';
    exception when insufficient_privilege then null; end;
  begin perform body from locker_private.personal_letter_publications; raise exception 'direct publication read';
    exception when insufficient_privilege then null; end;
  begin update locker_private.personal_letter_drafts set body='합성'; raise exception 'direct draft write';
    exception when insufficient_privilege then null; end;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  perform public.locker_personal_letter_publish(l,i,1);
  perform public.locker_personal_letter_save_draft(l,i,'10000000-0000-4000-8000-000000000033','바뀐 제목','새 수신자 본문',1);
  begin perform public.locker_personal_letter_publish(l,i,1); raise exception 'stale publish accepted';
    exception when serialization_failure then null; end;
  if public.locker_read(l) is distinct from current_setting('personal_test.owner_locker')::jsonb then
    raise exception 'letter data affected owner locker response';
  end if;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000032';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_list(l) is distinct from jsonb_build_array(
    jsonb_build_object('id',i,'title','첫 제목','revision',1)) or
    public.locker_personal_letter_read(l,i) is distinct from
    jsonb_build_object('id',i,'title','첫 제목','body','첫 본문','revision',1) then
    raise exception 'old recipient saw draft or wrong snapshot';
  end if;
  if public.locker_read(l) is distinct from current_setting('personal_test.member_locker')::jsonb
    or public.locker_list() is distinct from current_setting('personal_test.member_index')::jsonb then
    raise exception 'letter data affected member locker response';
  end if;
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$
declare
  l uuid := current_setting('personal_test.locker')::uuid;
  i uuid := current_setting('personal_test.letter')::uuid;
  candidate uuid;
begin
  if public.locker_personal_letter_list(l) is distinct from '[]'::jsonb then
    raise exception 'draft recipient discovered an unpublished change';
  end if;
  foreach candidate in array array[i,gen_random_uuid()] loop
    begin perform public.locker_personal_letter_read(l,candidate); raise exception 'unexpected personal letter access';
    exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
  end loop;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$ begin
  perform public.locker_personal_letter_publish(current_setting('personal_test.locker')::uuid,
    current_setting('personal_test.letter')::uuid,2);
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000032';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_list(l) is distinct from '[]'::jsonb then raise exception 'former recipient still listed'; end if;
  begin perform public.locker_personal_letter_read(l,i); raise exception 'former recipient still reads';
    exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_read(l,i) is distinct from
    jsonb_build_object('id',i,'title','바뀐 제목','body','새 수신자 본문','revision',2) then
    raise exception 'new recipient cannot read republished revision';
  end if;
end;
$$;

reset role;
insert into locker_private.memberships(locker_id,user_id) values
 (current_setting('personal_test.other')::uuid,'10000000-0000-4000-8000-000000000035');
select set_config('personal_test.first_period',membership_instance_id::text,true)
 from locker_private.memberships where locker_id=current_setting('personal_test.locker')::uuid
 and user_id='10000000-0000-4000-8000-000000000033';
set local role authenticated;
do $$
declare l uuid := current_setting('personal_test.locker')::uuid;
  i uuid := current_setting('personal_test.letter')::uuid;
  subject text; candidate uuid;
begin
  foreach subject in array array['10000000-0000-4000-8000-000000000034','10000000-0000-4000-8000-000000000035'] loop
    perform set_config('request.jwt.claim.sub',subject,true);
    foreach candidate in array array[l,gen_random_uuid()] loop
      begin perform public.locker_personal_letter_list(candidate); raise exception 'unauthorized list';
        exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
    end loop;
    foreach candidate in array array[i,gen_random_uuid()] loop
      begin perform public.locker_personal_letter_read(l,candidate); raise exception 'unauthorized read';
        exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
    end loop;
  end loop;
  begin perform public.locker_personal_letter_read(current_setting('personal_test.other')::uuid,i);
    raise exception 'letter resolved under a different locker';
    exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
end;
$$;

set local role anon;
do $$
declare l uuid := current_setting('personal_test.locker')::uuid;
begin
  begin perform public.locker_personal_letter_list(l); raise exception 'anon listed letters';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_read(l,current_setting('personal_test.letter')::uuid);
    raise exception 'anon read body'; exception when insufficient_privilege then null; end;
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
set local request.jwt.claims = '{"is_anonymous":true}';
do $$ begin
  begin perform public.locker_personal_letter_list(current_setting('personal_test.locker')::uuid);
    raise exception 'anonymous-auth list allowed'; exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_read(current_setting('personal_test.locker')::uuid,
    current_setting('personal_test.letter')::uuid);
    raise exception 'anonymous-auth read allowed'; exception when insufficient_privilege then null; end;
end; $$;
set local request.jwt.claims = '{}';

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid;
  c uuid := '10000000-0000-4000-8000-000000000033';
  invitation jsonb;
begin
  -- Leave an unpublished edit bound to the period that is about to end.
  perform public.locker_personal_letter_save_draft(l,current_setting('personal_test.letter')::uuid,c,
    '이전 회차 초안','이전 회차 수정 본문',2);
  if public.locker_personal_letter_draft_read_status(l,current_setting('personal_test.letter')::uuid)->'publicationRevoked'
       is distinct from 'false'::jsonb then raise exception 'active publication marked revoked'; end if;
  perform public.locker_remove_member(l,c);
  if public.locker_personal_letter_draft_read_status(l,current_setting('personal_test.letter')::uuid)->'publicationRevoked'
       is distinct from 'true'::jsonb then raise exception 'removed publication not marked revoked'; end if;
  invitation := public.locker_invite_create(l,c);
  perform set_config('personal_test.reinvite_id',invitation->>'id',true);
  perform set_config('personal_test.reinvite_token',invitation->>'token',true);
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  perform public.locker_invite_request(current_setting('personal_test.reinvite_token'));
  begin perform public.locker_personal_letter_list(l); raise exception 'removed member listed letters';
    exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_read(l,i); raise exception 'removed member read letter in same session';
    exception when insufficient_privilege then null; end;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  perform public.locker_invite_decide(l,current_setting('personal_test.reinvite_id')::uuid,'approve');
  if public.locker_personal_letter_draft_read(l,i)->'recipientActive' is distinct from 'false'::jsonb then
    raise exception 'old draft treated as bound to the new period';
  end if;
  if public.locker_personal_letter_draft_read_status(l,i)->>'body' is distinct from '이전 회차 수정 본문'
     or public.locker_personal_letter_draft_read_status(l,i)->'publicationRevoked' is distinct from 'true'::jsonb
     or not (public.locker_personal_letter_draft_list_status(l) @> jsonb_build_array(
       jsonb_build_object('id',i,'publicationRevoked',true))) then
    raise exception 'old publication or retained draft incorrectly represented after reapproval';
  end if;
  begin
    perform public.locker_personal_letter_publish(l,i,3);
    raise exception 'old-period draft was published after reapproval';
  exception when insufficient_privilege then
    if sqlerrm <> 'personal letter recipient must be selected and draft saved again' then raise; end if;
  end;
end;
$$;
reset role;
do $$
begin
  if not exists (select 1 from locker_private.memberships
    where locker_id=current_setting('personal_test.locker')::uuid and user_id='10000000-0000-4000-8000-000000000033'
      and membership_instance_id <> current_setting('personal_test.first_period')::uuid) then
    raise exception 'reapproval did not create a new membership instance';
  end if;
end;
$$;
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_list(l) is distinct from '[]'::jsonb then raise exception 'old publication automatically relisted'; end if;
  begin perform public.locker_personal_letter_read(l,i); raise exception 'old publication automatically restored';
    exception when insufficient_privilege then if sqlerrm <> 'personal letter unavailable' then raise; end if; end;
  if public.locker_common_letter_read(l,current_setting('personal_test.common')::uuid)->>'body' is distinct from
    '공통 본문' then raise exception 'rejoined member lost access to common publication'; end if;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  perform public.locker_personal_letter_save_draft(l,i,'10000000-0000-4000-8000-000000000033',
    '다시 보낼 제목','다시 보낼 본문',3);
  if public.locker_personal_letter_draft_read_status(l,i)->'publicationRevoked' is distinct from 'true'::jsonb
     or public.locker_personal_letter_draft_read_status(l,i)->'recipientActive' is distinct from 'true'::jsonb then
    raise exception 'resaving cleared old publication revocation or did not rebind the draft';
  end if;
end;
$$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$ begin
  if public.locker_personal_letter_list(current_setting('personal_test.locker')::uuid) is distinct from '[]'::jsonb then
    raise exception 'resaving automatically published the draft';
  end if;
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$ begin
  perform public.locker_personal_letter_publish(current_setting('personal_test.locker')::uuid,
    current_setting('personal_test.letter')::uuid,4);
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_read(l,i) is distinct from jsonb_build_object(
    'id',i,'title','다시 보낼 제목','body','다시 보낼 본문','revision',4) then
    raise exception 'explicit resend did not reach current period';
  end if;
end;
$$;
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  begin perform public.locker_personal_letter_delete(l,i,4);
    raise exception 'recipient allowed to delete'; exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_draft_read_status(l,i);
    raise exception 'recipient allowed to read owner draft status'; exception when insufficient_privilege then null; end;
  begin perform public.locker_personal_letter_draft_list_status(l);
    raise exception 'recipient allowed to list owner draft status'; exception when insufficient_privilege then null; end;
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000031';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_draft_read_status(l,i)->'publicationRevoked' is distinct from 'false'::jsonb then
    raise exception 'current publication still marked revoked';
  end if;
  begin perform public.locker_personal_letter_delete(l,i,3);
    raise exception 'stale delete succeeded'; exception when serialization_failure then null; end;
  begin perform public.locker_personal_letter_delete(current_setting('personal_test.other')::uuid,i,4);
    raise exception 'cross-locker delete succeeded'; exception when insufficient_privilege then null; end;
  if public.locker_personal_letter_delete(l,i,4) is distinct from '{"deleted":true}'::jsonb then
    raise exception 'owner delete did not acknowledge'; end if;
  if public.locker_personal_letter_draft_list_status(l) @> jsonb_build_array(jsonb_build_object('id',i)) then
    raise exception 'owner delete did not remove draft'; end if;
end; $$;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000033';
do $$
declare l uuid := current_setting('personal_test.locker')::uuid; i uuid := current_setting('personal_test.letter')::uuid;
begin
  if public.locker_personal_letter_list(l) is distinct from '[]'::jsonb then raise exception 'deleted publication listed'; end if;
  begin perform public.locker_personal_letter_read(l,i);
    raise exception 'deleted publication readable'; exception when insufficient_privilege then null; end;
  if public.locker_common_letter_read(l,current_setting('personal_test.common')::uuid)->>'body' is distinct from '공통 본문'
    then raise exception 'unrelated common publication changed'; end if;
end; $$;
reset role;
do $$
begin
  if exists(select 1 from locker_private.personal_letter_drafts where id=current_setting('personal_test.letter')::uuid)
     or exists(select 1 from locker_private.personal_letter_publications where id=current_setting('personal_test.letter')::uuid)
    then raise exception 'deleted personal data retained in letter tables'; end if;
end; $$;
rollback;
