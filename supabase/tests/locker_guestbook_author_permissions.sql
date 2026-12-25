begin;
insert into auth.users(id,aud,role)
select ('13000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'authenticated','authenticated'
from generate_series(1,4) i;
insert into locker_private.lockers(id,owner_id) values
 ('23000000-0000-4000-8000-000000000001','13000000-0000-4000-8000-000000000001'),
 ('23000000-0000-4000-8000-000000000002','13000000-0000-4000-8000-000000000004');
insert into locker_private.memberships(locker_id,user_id) values
 ('23000000-0000-4000-8000-000000000001','13000000-0000-4000-8000-000000000002'),
 ('23000000-0000-4000-8000-000000000001','13000000-0000-4000-8000-000000000003');
insert into locker_private.guestbook_entries(locker_id,body,visibility) values
 ('23000000-0000-4000-8000-000000000001','기존 비공개','owner'),
 ('23000000-0000-4000-8000-000000000001','기존 공개','group');
select set_config('gb.l','23000000-0000-4000-8000-000000000001',true);
set local role authenticated;
set local request.jwt.claim.sub='13000000-0000-4000-8000-000000000002';

do $$
declare l uuid:=current_setting('gb.l'); r jsonb; entry jsonb; instance_id uuid;
begin
  if has_function_privilege('anon','public.locker_guestbook_list_v2(uuid,timestamptz,uuid)','execute') then
    raise exception 'anonymous v2 access';end if;
  r:=public.locker_member_names(l);
  instance_id:=(r->0->>'instanceId')::uuid;
  perform public.locker_member_name_save(l,auth.uid(),instance_id,'합성 작성자');
  perform public.locker_guestbook_submit(l,'33000000-0000-4000-8000-000000000001','본인 전용');
  perform public.locker_guestbook_submit(l,'33000000-0000-4000-8000-000000000002','본인 공개','group');
  r:=public.locker_guestbook_list_v2(l);
  if jsonb_array_length(r)<>3 then raise exception 'bad author list';end if;
  for entry in select value from jsonb_array_elements(r) loop
    if (entry->>'canDelete')::boolean <> (entry->>'body' in ('본인 전용','본인 공개')) then
      raise exception 'bad author permission marker';end if;
    if not (entry ? 'authorName') or entry ?| array['authorId','authorMembershipId','email']
      or (entry->>'authorName' not in ('합성 작성자','기존 작성자')) then
      raise exception 'unsafe or missing guestbook author name';
    end if;
    if entry->>'body'='본인 전용' then
      perform set_config('gb.private',entry->>'id',true);
      if public.locker_guestbook_read(l,(entry->>'id')::uuid)->>'body'<>'본인 전용' then raise exception 'own private read';end if;
    elsif entry->>'body'='본인 공개' then
      perform set_config('gb.group',entry->>'id',true);
    end if;
  end loop;
end $$;

set local request.jwt.claim.sub='13000000-0000-4000-8000-000000000003';
do $$
declare l uuid:=current_setting('gb.l'); i uuid:=current_setting('gb.group');
begin
  if jsonb_array_length(public.locker_guestbook_list_v2(l))<>2 then raise exception 'peer sees private';end if;
  begin perform public.locker_guestbook_read(l,current_setting('gb.private')::uuid);raise exception 'peer private read';exception when insufficient_privilege then null;end;
  begin perform public.locker_guestbook_delete(l,i);raise exception 'peer deleted';exception when insufficient_privilege then null;end;
  begin perform public.locker_guestbook_list_v2('23000000-0000-4000-8000-000000000002');raise exception 'cross-locker list';exception when insufficient_privilege then null;end;
  begin perform public.locker_guestbook_delete('23000000-0000-4000-8000-000000000002',i);raise exception 'cross-locker delete';exception when insufficient_privilege then null;end;
end $$;

set local request.jwt.claim.sub='13000000-0000-4000-8000-000000000002';
do $$
declare l uuid:=current_setting('gb.l'); i uuid:=current_setting('gb.group'); r jsonb;
begin
  perform public.locker_guestbook_delete(l,i);
  perform public.locker_guestbook_submit(l,'33000000-0000-4000-8000-000000000002','중복 재생성 거부','group');
  begin perform public.locker_guestbook_read(l,i);raise exception 'deleted row returned';exception when insufficient_privilege then null;end;
  perform public.locker_guestbook_submit(l,'33000000-0000-4000-8000-000000000003','직접 삭제할 전용');
  r:=public.locker_guestbook_list_v2(l);
  select value into r from jsonb_array_elements(r) where value->>'body'='직접 삭제할 전용';
  perform public.locker_guestbook_delete(l,(r->>'id')::uuid);
  if jsonb_array_length(public.locker_guestbook_list_v2(l))<>2 then raise exception 'delete or retry failed';end if;
end $$;

set local request.jwt.claim.sub='13000000-0000-4000-8000-000000000001';
select public.locker_remove_member(current_setting('gb.l')::uuid,'13000000-0000-4000-8000-000000000002');
set local request.jwt.claim.sub='13000000-0000-4000-8000-000000000002';
do $$ begin
  begin perform public.locker_guestbook_list_v2(current_setting('gb.l')::uuid);raise exception 'removed author listed';exception when insufficient_privilege then null;end;
  begin perform public.locker_guestbook_delete(current_setting('gb.l')::uuid,current_setting('gb.private')::uuid);
  raise exception 'removed author deleted';exception when insufficient_privilege then null;end;
end $$;
reset role;
insert into locker_private.memberships(locker_id,user_id) values
 ('23000000-0000-4000-8000-000000000001','13000000-0000-4000-8000-000000000002');
set local role authenticated;
do $$
declare r jsonb; entry jsonb;
begin
  r:=public.locker_guestbook_list_v2(current_setting('gb.l')::uuid);
  if jsonb_array_length(r)<>1 then raise exception 'rejoin restored private';end if;
  select value into entry from jsonb_array_elements(r) where value->>'body'='본인 공개';
  if entry->>'authorName'<>'이전 그룹원'
    or entry ?| array['authorId','authorMembershipId','email'] then
    raise exception 'rejoined membership was linked to the prior author identity';
  end if;
  begin perform public.locker_guestbook_delete(current_setting('gb.l')::uuid,current_setting('gb.private')::uuid);
  raise exception 'rejoin restored deletion';exception when insufficient_privilege then null;end;
end $$;
set local request.jwt.claim.sub='13000000-0000-4000-8000-000000000001';
do $$ begin
  if jsonb_array_length(public.locker_guestbook_list_v2(current_setting('gb.l')::uuid))<>3 then raise exception 'owner or legacy access changed';end if;
  perform public.locker_guestbook_delete(current_setting('gb.l')::uuid,current_setting('gb.private')::uuid);
end $$;
rollback;
