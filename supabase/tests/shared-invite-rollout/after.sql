-- Preserve the pre-migration fixture for the subsequent two-connection race.
begin;
do $$
declare seed shared_invite_rollout_fixture.seed%rowtype; link jsonb; reply jsonb; rejected uuid;
begin
  select * into strict seed from shared_invite_rollout_fixture.seed;
  if not exists(select 1 from locker_private.memberships where locker_id=seed.locker and membership_instance_id=seed.existing_period and display_name='기존 이름')
     or not exists(select 1 from locker_private.invitations where id=seed.pending_id and status='pending') then
    raise exception 'legacy data did not survive rollout';
  end if;
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
  link:=public.locker_invite_link_create(seed.locker);
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000003',true);
  begin perform public.locker_invite_apply(link->>'token','중복 대상');raise exception 'legacy pending admitted twice'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000005',true);
  begin perform public.locker_invite_apply(seed.expired_token,'만료 대상');raise exception 'expired legacy token admitted'; exception when insufficient_privilege then null; end;
  begin perform public.locker_invite_apply(seed.valid_token,'다른 계정');raise exception 'forwarded legacy token admitted'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000004',true);
  reply:=public.locker_invite_apply(seed.valid_token,'기존 대상');
  if reply is distinct from '{"status":"pending","code":null}'::jsonb then raise exception 'valid legacy token failed';end if;
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
  perform public.locker_invite_application_decide(seed.locker,seed.pending_id,'approve');

  -- Account-only cascade deletes these fields for pending, rejected and expired requests.
  for i in 7..9 loop
    perform set_config('request.jwt.claim.sub',('92000000-0000-4000-8000-'||lpad(i::text,12,'0')),true);
    perform public.locker_invite_apply(link->>'token','임시 신청 표시');
  end loop;
  select id into strict rejected from locker_private.shared_invite_requests
    where locker_id=seed.locker and user_id='92000000-0000-4000-8000-000000000008';
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
  perform public.locker_invite_application_decide(seed.locker,rejected,'reject');
  update locker_private.shared_invite_requests set created_at=created_at-interval '25 hours',expires_at=expires_at-interval '25 hours'
    where locker_id=seed.locker and user_id='92000000-0000-4000-8000-000000000009';
  if (select count(*) from locker_private.shared_invite_requests where locker_id=seed.locker and display_name='임시 신청 표시')<>3 then
    raise exception 'terminal application name retention changed unexpectedly';
  end if;
  delete from auth.users where id in ('92000000-0000-4000-8000-000000000007',
    '92000000-0000-4000-8000-000000000008','92000000-0000-4000-8000-000000000009');
  if exists(select 1 from locker_private.shared_invite_requests where locker_id=seed.locker)
    or not exists(select 1 from locker_private.shared_invite_links where locker_id=seed.locker)
    or not exists(select 1 from locker_private.memberships where locker_id=seed.locker and membership_instance_id=seed.existing_period) then
    raise exception 'incorrect account-only cascade scope';
  end if;
  -- Leave no raw shared token or active link when the concurrency fixture starts.
  perform public.locker_invite_link_revoke(seed.locker,(link->>'id')::uuid);
end $$;
commit;
