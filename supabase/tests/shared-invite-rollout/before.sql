-- Test-only state crossing the migration. Use only a disposable database.
begin;
create schema shared_invite_rollout_fixture;
create table shared_invite_rollout_fixture.seed (
  locker uuid not null, existing_period uuid not null, pending_id uuid not null,
  valid_token text not null, expired_token text not null, race_token text not null
);
insert into auth.users(id,aud,role)
select ('92000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'authenticated','authenticated'
from generate_series(1,9) n;

do $$
declare l uuid; period uuid; pending jsonb; valid jsonb; expired jsonb; race jsonb;
begin
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000001',true);
  l:=public.locker_create_with_retention(365);
  insert into locker_private.memberships(locker_id,user_id,display_name)
    values(l,'92000000-0000-4000-8000-000000000002','기존 이름') returning membership_instance_id into period;
  pending:=public.locker_invite_create(l,'92000000-0000-4000-8000-000000000003');
  valid:=public.locker_invite_create(l,'92000000-0000-4000-8000-000000000004');
  expired:=public.locker_invite_create(l,'92000000-0000-4000-8000-000000000005');
  race:=public.locker_invite_create(l,'92000000-0000-4000-8000-000000000006');
  update locker_private.invitations set created_at=created_at-interval '25 hours',expires_at=expires_at-interval '25 hours'
    where id=(expired->>'id')::uuid;
  perform set_config('request.jwt.claim.sub','92000000-0000-4000-8000-000000000003',true);
  perform public.locker_invite_request(pending->>'token');
  insert into shared_invite_rollout_fixture.seed values(l,period,(pending->>'id')::uuid,valid->>'token',expired->>'token',race->>'token');
end $$;
commit;
