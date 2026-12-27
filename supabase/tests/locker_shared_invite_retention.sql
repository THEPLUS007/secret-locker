-- Isolated database only. Verify the same invoker-rights function used by the runbook.
begin;
insert into auth.users(id,aud,role)
select ('93000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated'
from generate_series(1,8) n;

do $$
declare
  owner uuid:='93000000-0000-4000-8000-000000000001';
  member uuid:='93000000-0000-4000-8000-000000000002';
  applicant uuid;
  locker uuid;
  link jsonb;
  letter uuid;
  request_id uuid;
  retained_id uuid;
  old_code text;
  request_ids uuid[]:=array[]::uuid[];
  decision text;
  history jsonb;
  terminal locker_private.shared_invite_requests%rowtype;
  cutoff timestamptz:=statement_timestamp()-interval '720 hours';
begin
  if exists(select 1 from unnest(array['anon','authenticated','service_role']) as role_name
    where has_function_privilege(role_name,'locker_private.shared_invite_retention(boolean)','execute')) then
    raise exception 'cleanup callable by application role';
  end if;

  perform set_config('request.jwt.claims','{}',true);
  perform set_config('request.jwt.claim.sub',owner::text,true);
  locker:=public.locker_create_with_retention(365);
  perform public.locker_save_draft(locker,
    '{"title":"보관 검증","albumTitle":"기록","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}',0);
  perform public.locker_publish(locker,1);
  link:=public.locker_invite_link_create(locker);
  for i in 2..7 loop
    applicant:=('93000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
    perform set_config('request.jwt.claim.sub',applicant::text,true);
    perform public.locker_invite_apply(link->>'token','신청 합성');
    select id into strict request_id from locker_private.shared_invite_requests
      where locker_id=locker and user_id=applicant;
    request_ids:=array_append(request_ids,request_id);
  end loop;

  perform set_config('request.jwt.claim.sub',owner::text,true);
  for i in 1..3 loop
    decision:=(array['approve','reject','revoke'])[i];
    perform public.locker_invite_application_decide(locker,request_ids[i],decision);
    select * into strict terminal from locker_private.shared_invite_requests where id=request_ids[i];
    if terminal.ended_at is null or terminal.ended_at not between statement_timestamp() and clock_timestamp()
      or terminal.ended_at>=terminal.expires_at then
      raise exception 'incorrect decision timestamp for %',decision;
    end if;
  end loop;
  update locker_private.shared_invite_requests set
    created_at=cutoff-interval '25 hours',expires_at=cutoff-interval '1 hour'
    where id=request_ids[4];
  -- A still-active link near its boundary can be revoked normally.
  update locker_private.shared_invite_links set created_at=statement_timestamp()-interval '23 hours 59 minutes',
    expires_at=statement_timestamp()+interval '1 minute' where id=(link->>'id')::uuid;
  perform public.locker_invite_link_revoke(locker,(link->>'id')::uuid);
  begin
    perform public.locker_invite_link_revoke(locker,(link->>'id')::uuid);
    raise exception 'duplicate revoke succeeded';
  exception when insufficient_privilege then null;
  end;
  if (select ended_at from locker_private.shared_invite_requests where id=request_ids[5])
      is distinct from (select revoked_at from locker_private.shared_invite_links where id=(link->>'id')::uuid)
    or exists(select 1 from locker_private.shared_invite_requests
      where id=request_ids[4] and (status<>'pending' or ended_at is not null)) then
    raise exception 'link revocation changed natural expiry or failed to set an exact end time';
  end if;

  letter:=(public.locker_personal_letter_save_draft(locker,null,member,'편지 제목','보존된 편지',0)->>'id')::uuid;
  perform public.locker_personal_letter_publish(locker,letter,1);
  update locker_private.shared_invite_requests set
    created_at=cutoff-interval '12 hours',expires_at=cutoff+interval '12 hours',ended_at=cutoff
    where id=request_ids[1] returning code into old_code;
  update locker_private.shared_invite_requests set
    created_at=cutoff-interval '12 hours',expires_at=cutoff+interval '12 hours',ended_at=cutoff+interval '5 minutes'
    where id=request_ids[2] returning id into retained_id;
  update locker_private.shared_invite_requests set
    created_at=cutoff-interval '12 hours',expires_at=cutoff+interval '12 hours',ended_at=cutoff-interval '1 minute'
    where id=request_ids[3];

  -- A live request on a fresh link still participates in normal admission and approval.
  link:=public.locker_invite_link_create(locker);
  perform set_config('request.jwt.claim.sub','93000000-0000-4000-8000-000000000008',true);
  perform public.locker_invite_apply(link->>'token','유효한 신청');
  perform set_config('request.jwt.claim.sub',owner::text,true);

  insert into locker_private.invitations(locker_id,recipient_id,token_hash,created_at,expires_at,status)
    values(locker,member,sha256(convert_to('synthetic legacy retention','UTF8')),
      cutoff-interval '25 hours',cutoff-interval '1 hour','approved');

  history:=public.locker_invite_queue(locker,true,null,null)->'rows';
  if exists(select 1 from jsonb_array_elements(history) r
      where (r->>'id')::uuid=any(array[request_ids[1],request_ids[3],request_ids[4]]))
    or not exists(select 1 from jsonb_array_elements(history) r where (r->>'id')::uuid=retained_id)
    or not exists(select 1 from jsonb_array_elements(history) r where (r->>'legacy')::boolean)
    or public.locker_invite_queue(locker,true,null,old_code)->'rows'<>'[]'::jsonb then
    raise exception 'unexpected owner history at retention boundary';
  end if;
  if locker_private.shared_invite_retention(false)<>3 then raise exception 'unexpected dry-run count'; end if;
  begin
    if locker_private.shared_invite_retention(true)<>3
      or locker_private.shared_invite_retention(false)<>0 then
      raise exception 'unexpected deletion count or repeated candidate';
    end if;
    raise exception using errcode='Z0001',message='undo test cleanup';
  exception when sqlstate 'Z0001' then null;
  end;
  if locker_private.shared_invite_retention(false)<>3 then raise exception 'rollback failed'; end if;
  if locker_private.shared_invite_retention(true)<>3
    or locker_private.shared_invite_retention(true)<>0 then raise exception 'cleanup is not bounded or repeatable'; end if;
  if not exists(select 1 from locker_private.shared_invite_requests where id=retained_id)
    or jsonb_array_length(public.locker_invite_queue(locker,false,null,null)->'rows')<>1
    or not exists(select 1 from locker_private.invitations where locker_id=locker) then
    raise exception 'cleanup removed a current or legacy record';
  end if;
  perform set_config('request.jwt.claim.sub',member::text,true);
  if (public.locker_personal_letter_read(locker,letter)->>'body') is distinct from '보존된 편지'
    or not exists(select 1 from locker_private.memberships
      where locker_id=locker and user_id=member and display_name='신청 합성') then
    raise exception 'cleanup affected membership or personal letter';
  end if;
end $$;
rollback;
