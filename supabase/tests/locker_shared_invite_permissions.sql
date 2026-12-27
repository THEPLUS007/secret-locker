-- Run only in an isolated PostgreSQL harness after all migrations.
begin;
insert into auth.users(id,aud,role)
select ('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated'
from generate_series(1,44) n;

do $$
declare name text;
begin
  foreach name in array array['public.locker_invite_link_create(uuid)','public.locker_invite_link_revoke(uuid,uuid)',
    'public.locker_invite_apply(text,text)','public.locker_invite_application_decide(uuid,uuid,text)',
    'public.locker_invite_queue(uuid,boolean,uuid,text)'] loop
    if has_function_privilege('anon',name,'EXECUTE') or has_function_privilege('service_role',name,'EXECUTE')
      or not has_function_privilege('authenticated',name,'EXECUTE') then raise exception 'incorrect RPC grant'; end if;
  end loop;
  if has_function_privilege('authenticated','public.locker_invite_create(uuid,uuid)','EXECUTE') then
    raise exception 'legacy creation not retired';
  end if;
  foreach name in array array['locker_private.shared_invite_links','locker_private.shared_invite_requests'] loop
    if has_table_privilege('authenticated',name,'SELECT') or has_table_privilege('service_role',name,'INSERT')
      or not (select relrowsecurity from pg_class where oid=name::regclass) then raise exception 'invite table not private'; end if;
  end loop;
end $$;
set local role authenticated;

do $$
declare
  owner uuid:='91000000-0000-4000-8000-000000000001';
  locker uuid; applicant uuid; invite jsonb; replacement jsonb; response jsonb;
  queue jsonb; first_code text; first_request uuid; second_request uuid; old_letter uuid;
  common_letter uuid; diary_entry uuid; private_guestbook uuid; peer_code text; peer_request uuid;
  peer uuid:='91000000-0000-4000-8000-000000000004';
  first_member uuid:='91000000-0000-4000-8000-000000000002';
begin
  perform set_config('request.jwt.claims','{}',true);
  perform set_config('request.jwt.claim.sub',owner::text,true);
  locker:=public.locker_create_with_retention(365);
  perform public.locker_save_draft(locker,'{"title":"합성 관물대","albumTitle":"기록","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}'::jsonb,0);
  perform public.locker_publish(locker,1);
  common_letter:=(public.locker_common_letter_save_draft(locker,null,'공통 회귀','공통 본문',0)->>'id')::uuid;
  perform public.locker_common_letter_publish(locker,common_letter,1);
  diary_entry:=(public.locker_diary_save_entry(locker,null,current_date,'일기 회귀','일기 본문',0)->>'id')::uuid;
  perform public.locker_diary_publish_entry(locker,diary_entry,1);
  invite:=public.locker_invite_link_create(locker);
  begin perform public.locker_invite_link_create(locker);raise exception 'second active link'; exception when invalid_parameter_value then null; end;
  for i in 2..26 loop
    applicant:=('91000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
    perform set_config('request.jwt.claim.sub',applicant::text,true);
    response:=public.locker_invite_apply(invite->>'token','동일한 표시 이름');
    if response->>'status'<>'pending' or response->>'code' !~ '^[0-9a-f]{10}$' then raise exception 'admission failed'; end if;
    if public.locker_list() @> jsonb_build_array(jsonb_build_object('id',locker)) then
      raise exception 'unapproved applicant received membership';
    end if;
    if i=2 then
      first_code:=response->>'code';
      begin perform public.locker_common_letter_read(locker,common_letter);raise exception 'pending member read group letter'; exception when insufficient_privilege then null; end;
      begin perform public.locker_diary_list_shared(locker);raise exception 'pending member read diary'; exception when insufficient_privilege then null; end;
      begin perform public.locker_guestbook_list_v2(locker);raise exception 'pending member read guestbook'; exception when insufficient_privilege then null; end;
      if public.locker_invite_apply(invite->>'token','중복 신청')->>'code'<>first_code then raise exception 'retry receipt changed'; end if;
    end if;
    if i=4 then peer_code:=response->>'code'; end if;
  end loop;
  begin perform public.locker_invite_queue(locker,false,null,null);raise exception 'nonowner queue visible'; exception when insufficient_privilege then null; end;
  begin perform public.locker_invite_apply(invite->>'token','<name>');raise exception 'invalid name accepted'; exception when invalid_parameter_value then null; end;

  perform set_config('request.jwt.claim.sub',owner::text,true);
  queue:=public.locker_invite_queue(locker,false,null,null);
  if jsonb_array_length(queue->'rows')<>25 or queue::text like '%recipientId%' or queue::text like '%token%'
     or exists(select 1 from jsonb_array_elements(queue->'rows') row where row->>'requestedAt' is null) then
    raise exception 'owner queue leaked identity or lost a request';
  end if;
  select (row->>'id')::uuid into first_request from jsonb_array_elements(queue->'rows') row where row->>'code'=first_code;
  select (row->>'id')::uuid into second_request from jsonb_array_elements(queue->'rows') row where row->>'code' not in (first_code,peer_code) limit 1;
  select (row->>'id')::uuid into peer_request from jsonb_array_elements(queue->'rows') row where row->>'code'=peer_code;
  perform public.locker_invite_application_decide(locker,first_request,'approve');
  perform public.locker_invite_application_decide(locker,peer_request,'approve');
  perform set_config('request.jwt.claim.sub',first_member::text,true);
  if (public.locker_common_letter_read(locker,common_letter)->>'body') is distinct from '공통 본문'
     or not public.locker_diary_list_shared(locker) @> '[{"title":"일기 회귀"}]'::jsonb then
    raise exception 'approved member could not read published content';
  end if;
  begin perform public.locker_common_letter_draft_list(locker);raise exception 'member read common drafts'; exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_list_drafts(locker);raise exception 'member read diary drafts'; exception when insufficient_privilege then null; end;
  perform public.locker_guestbook_submit(locker,gen_random_uuid(),'공개 방명록','group');
  perform public.locker_guestbook_submit(locker,gen_random_uuid(),'비공개 방명록');
  select (row->>'id')::uuid into private_guestbook from jsonb_array_elements(public.locker_guestbook_list_v2(locker)) row
    where row->>'body'='비공개 방명록' and row->>'authorName'='동일한 표시 이름';
  if private_guestbook is null then raise exception 'new member name or private entry missing'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if public.locker_guestbook_list_v2(locker) @> '[{"body":"비공개 방명록"}]'::jsonb
     or not public.locker_guestbook_list_v2(locker) @> '[{"body":"공개 방명록"}]'::jsonb then
    raise exception 'guestbook scope changed for shared member';
  end if;
  begin perform public.locker_guestbook_read(locker,private_guestbook);raise exception 'peer read private guestbook'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  if not public.locker_member_names(locker) @> '[{"name":"동일한 표시 이름"}]'::jsonb then raise exception 'approved display name missing'; end if;
  perform public.locker_invite_application_decide(locker,second_request,'reject');
  perform public.locker_invite_link_revoke(locker,(invite->>'id')::uuid);
  if jsonb_array_length(public.locker_invite_queue(locker,false,null,null)->'rows')<>0 then raise exception 'revoked link left pending requests'; end if;
  queue:=public.locker_invite_queue(locker,true,null,null);
  if jsonb_array_length(queue->'rows')<>20 or queue->>'next' is null
    or jsonb_array_length(public.locker_invite_queue(locker,true,(queue->>'next')::uuid,null)->'rows')<>5
    or jsonb_array_length(public.locker_invite_queue(locker,true,null,first_code)->'rows')<>1 then
    raise exception 'history paging or lookup failed';
  end if;
  replacement:=public.locker_invite_link_create(locker);
  if replacement->>'token'=invite->>'token' then raise exception 'replacement reused bearer token'; end if;
  old_letter:=(public.locker_personal_letter_save_draft(locker,null,first_member,'이전 편지','기존 멤버십 기간',0)->>'id')::uuid;
  perform public.locker_personal_letter_publish(locker,old_letter,1);
  perform set_config('request.jwt.claim.sub',first_member::text,true);
  perform public.locker_personal_letter_read(locker,old_letter);
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform public.locker_remove_member(locker,first_member);
  perform set_config('request.jwt.claim.sub',first_member::text,true);
  begin perform public.locker_personal_letter_read(locker,old_letter);raise exception 'removed member read old letter'; exception when insufficient_privilege then null; end;
  begin perform public.locker_common_letter_read(locker,common_letter);raise exception 'removed member read group letter'; exception when insufficient_privilege then null; end;
  begin perform public.locker_diary_list_shared(locker);raise exception 'removed member read diary'; exception when insufficient_privilege then null; end;
  begin perform public.locker_guestbook_list_v2(locker);raise exception 'removed member listed guestbook'; exception when insufficient_privilege then null; end;
  response:=public.locker_invite_apply(replacement->>'token','재가입 표시 이름');
  perform set_config('request.jwt.claim.sub',owner::text,true);
  select (row->>'id')::uuid into first_request from jsonb_array_elements(public.locker_invite_queue(locker,false,null,null)->'rows') row
    where row->>'code'=response->>'code';
  perform public.locker_invite_application_decide(locker,first_request,'approve');
  perform set_config('request.jwt.claim.sub',first_member::text,true);
  begin perform public.locker_personal_letter_read(locker,old_letter);raise exception 'rejoining restored old letter'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000027',true);
  begin perform public.locker_invite_apply(invite->>'token','폐기 링크');raise exception 'revoked bearer accepted'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform public.locker_lifecycle_delete(locker,gen_random_uuid());
  perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000027',true);
  begin perform public.locker_invite_apply(replacement->>'token','삭제된 관물대');raise exception 'deleted locker accepted'; exception when insufficient_privilege then null; end;
end $$;

do $$
declare owner uuid:='91000000-0000-4000-8000-000000000001'; locker uuid; link jsonb; applicant uuid;
begin
  perform set_config('request.jwt.claim.sub',owner::text,true);
  locker:=public.locker_create_with_retention(365);
  for cycle in 1..5 loop
    link:=public.locker_invite_link_create(locker);
    if cycle in (1,2) then
      for i in 2..(case when cycle=1 then 41 else 21 end) loop
        applicant:=('91000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
        perform set_config('request.jwt.claim.sub',applicant::text,true);
        perform public.locker_invite_apply(link->>'token','신청 한도 검수');
      end loop;
      perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000042',true);
      begin perform public.locker_invite_apply(link->>'token','한도 초과');raise exception 'application limit exceeded';
      exception when insufficient_privilege then null; end;
    end if;
    perform set_config('request.jwt.claim.sub',owner::text,true);
    perform public.locker_invite_link_revoke(locker,(link->>'id')::uuid);
  end loop;
  begin perform public.locker_invite_link_create(locker);raise exception 'link limit exceeded';
  exception when invalid_parameter_value then null; end;
  perform public.locker_lifecycle_delete(locker,gen_random_uuid());

  locker:=public.locker_create_with_retention(365);
  for attempt in 1..4 loop
    link:=public.locker_invite_link_create(locker);
    perform set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000042',true);
    if attempt<4 then perform public.locker_invite_apply(link->>'token','계정 한도 검수');
    else
      begin perform public.locker_invite_apply(link->>'token','한도 초과');raise exception 'account limit exceeded';
      exception when insufficient_privilege then null; end;
    end if;
    perform set_config('request.jwt.claim.sub',owner::text,true);
    perform public.locker_invite_link_revoke(locker,(link->>'id')::uuid);
  end loop;
  perform public.locker_lifecycle_delete(locker,gen_random_uuid());
end $$;
reset role;
do $$
begin
  if exists(select 1 from locker_private.shared_invite_requests where user_id::text like '91000000-%') then raise exception 'requests survived locker deletion'; end if;
end $$;
rollback;
