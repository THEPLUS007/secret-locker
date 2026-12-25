-- Run only against the disposable PostgreSQL/Auth fixture after all migrations.
create function pg_temp.expect_denied(p_statement text)
returns void language plpgsql as $$
begin
  execute p_statement;
  raise exception 'expected lifecycle denial: %',p_statement;
exception when insufficient_privilege then
  return;
end;
$$;

do $$
declare
  owner uuid := '61000000-0000-4000-8000-000000000001';
  member uuid := '61000000-0000-4000-8000-000000000002';
  outsider uuid := '61000000-0000-4000-8000-000000000003';
  member_two uuid := '61000000-0000-4000-8000-000000000004';
  invite_recipient uuid := '61000000-0000-4000-8000-000000000005';
  locker uuid;
  legacy_locker uuid;
  membership uuid;
  membership_two uuid;
  invite_one uuid := '62000000-0000-4000-8000-000000000011';
  invite_two uuid := '62000000-0000-4000-8000-000000000012';
  invite_token uuid := '62000000-0000-4000-8000-000000000013';
  common_letter uuid := '65000000-0000-4000-8000-000000000013';
  diary_entry uuid := '67000000-0000-4000-8000-000000000011';
  diary_entry_two uuid := '67000000-0000-4000-8000-000000000012';
  guest_one uuid := '63000000-0000-4000-8000-000000000011';
  guest_two uuid := '63000000-0000-4000-8000-000000000012';
  album_one uuid := '64000000-0000-4000-8000-000000000011';
  album_two uuid := '64000000-0000-4000-8000-000000000012';
  album_pending uuid := '64000000-0000-4000-8000-000000000013';
  letter_one uuid := '65000000-0000-4000-8000-000000000011';
  letter_two uuid := '65000000-0000-4000-8000-000000000012';
  request_id uuid := '66000000-0000-4000-8000-000000000001';
  item uuid;
  result jsonb;
  days integer;
  sql_statement text;
  reads text[];
begin
  insert into auth.users(id,aud,role) values
    (owner,'authenticated','authenticated'),
    (member,'authenticated','authenticated'),
    (member_two,'authenticated','authenticated'),
    (outsider,'authenticated','authenticated'),
    (invite_recipient,'authenticated','authenticated')
    on conflict(id) do update set aud='authenticated',role='authenticated';

  perform set_config('request.jwt.claim.sub',owner::text,true);
  locker := public.locker_create_with_retention(30);
  if (select retention_days from locker_private.locker_lifecycle where locker_id=locker)<>30 then
    raise exception 'new locker did not receive selected 30-day retention';
  end if;

  legacy_locker := public.locker_create();
  if (select retention_days from locker_private.locker_lifecycle where locker_id=legacy_locker)<>365 then
    raise exception 'legacy create RPC did not receive 365-day default';
  end if;
  perform public.locker_lifecycle_delete(legacy_locker,gen_random_uuid());

  foreach days in array array[30,90,180,365] loop
    result:=public.locker_lifecycle_set(locker,days,gen_random_uuid());
    if (result->>'retentionDays')::integer<>days then
      raise exception 'retention choice % was not applied',days;
    end if;
  end loop;
  update locker_private.locker_lifecycle
  set expires_at=clock_timestamp()-interval '1 day',
      grace_ends_at=clock_timestamp()+interval '29 days'
  where locker_id=locker;
  result:=public.locker_lifecycle_extend(locker,gen_random_uuid());
  if result->>'state'<>'active' or (result->>'retentionDays')::integer<>365
    or (result->>'expiresAt')::timestamptz<=clock_timestamp()
    or abs(extract(epoch from ((result->>'graceEndsAt')::timestamptz
      -(result->>'expiresAt')::timestamptz-interval '30 days')))>1 then
    raise exception 'extension did not reactivate the locker';
  end if;

  insert into locker_private.memberships(locker_id,user_id)
  values(locker,member) returning membership_instance_id into membership;
  insert into locker_private.memberships(locker_id,user_id)
  values(locker,member_two) returning membership_instance_id into membership_two;
  perform public.locker_save_draft(locker,
    '{"title":"lifecycle","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}'::jsonb,0);
  perform public.locker_publish(locker,1);
  insert into locker_private.invitations(id,locker_id,recipient_id,token_hash,expires_at,status)
  values
    (invite_one,locker,outsider,decode(repeat('01',32),'hex'),clock_timestamp()+interval '1 day','pending'),
    (invite_two,locker,member_two,decode(repeat('02',32),'hex'),clock_timestamp()+interval '1 day','pending'),
    (invite_token,locker,invite_recipient,sha256(convert_to(repeat('a',64),'UTF8')),clock_timestamp()+interval '1 day','issued');
  insert into locker_private.guestbook_entries(locker_id,id,body,visibility,author_membership_id)
  values
    (locker,guest_one,'owner text','owner',membership),
    (locker,guest_two,'group text','group',membership_two);
  insert into locker_private.personal_letter_drafts(
    locker_id,id,recipient_id,membership_instance_id,revision,title,body)
  values
    (locker,letter_one,member,membership,1,'letter one','private body'),
    (locker,letter_two,member_two,membership_two,1,'letter two','private body');
  insert into locker_private.common_letter_drafts(locker_id,id,revision,title,body)
  values(locker,common_letter,1,'common letter','common body');
  insert into locker_private.album_photos(
    locker_id,id,author_id,membership_instance_id,request_id,status,original,preview,title)
  values
    (locker,album_one,owner,locker,gen_random_uuid(),'approved',decode('01','hex'),decode('02','hex'),'photo one'),
    (locker,album_two,owner,locker,gen_random_uuid(),'approved',decode('03','hex'),decode('04','hex'),'photo two'),
    (locker,album_pending,owner,locker,gen_random_uuid(),'pending',decode('05','hex'),decode('06','hex'),'photo pending');
  insert into locker_private.diary_drafts(locker_id,id,entry_date,is_legacy,revision,version,title,body)
  values
    (locker,diary_entry,current_date,true,1,1,'diary','private diary'),
    (locker,diary_entry_two,current_date+1,false,1,1,'diary two','private diary two');
  insert into locker_private.diary_publications(
    locker_id,entry_id,entry_date,date_is_migration_date,revision,title,body
  )
  values
    (locker,diary_entry,current_date,false,1,'diary','shared diary'),
    (locker,diary_entry_two,current_date+1,false,1,'diary two','shared diary two');
  insert into locker_private.door_photo_drafts(locker_id,original,crop_png)
  values(locker,decode('05','hex'),decode('06','hex'));

  perform set_config('request.jwt.claim.sub',member::text,true);
  if public.locker_read(locker)->>'role'<>'member' then raise exception 'member read scope changed'; end if;
  perform public.locker_common_letter_list(locker);
  perform public.locker_personal_letter_list(locker);
  perform public.locker_album_list(locker);
  perform public.locker_guestbook_list_v2(locker);
  perform public.locker_diary_read(locker);

  perform set_config('request.jwt.claim.sub',owner::text,true);
  update locker_private.locker_lifecycle
  set expires_at=clock_timestamp()-interval '1 day',
      grace_ends_at=clock_timestamp()+interval '29 days'
  where locker_id=locker;
  if locker_private.lifecycle_state(locker)<>'read_only'
    or public.locker_lifecycle_status(locker)->>'state'<>'read_only' then
    raise exception '30-day read-only grace state failed';
  end if;
  if public.locker_read(locker)->>'role'<>'owner' then
    raise exception 'owner read scope was lost during read-only grace';
  end if;

  perform pg_temp.expect_denied(format(
    'select public.locker_save_draft(%L::uuid,%L::jsonb,1)',
    locker,'{"title":"blocked","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}'));
  perform pg_temp.expect_denied(format('select public.locker_publish(%L::uuid,1)',locker));
  perform pg_temp.expect_denied(format(
    'select public.locker_common_letter_save_draft(%L::uuid,null,%L,%L,0)',
    locker,'title','body'));
  perform pg_temp.expect_denied(format(
    'select public.locker_common_letter_publish(%L::uuid,%L::uuid,1)',locker,common_letter));
  perform pg_temp.expect_denied(format(
    'select public.locker_personal_letter_save_draft(%L::uuid,null,%L::uuid,%L,%L,0)',
    locker,member,'title','body'));
  perform pg_temp.expect_denied(format(
    'select public.locker_personal_letter_publish(%L::uuid,%L::uuid,1)',locker,letter_two));
  perform pg_temp.expect_denied(format(
    'select public.locker_diary_save_draft(%L::uuid,%L,%L,1)',locker,'title','body'));
  perform pg_temp.expect_denied(format('select public.locker_diary_publish(%L::uuid,1)',locker));
  perform set_config('request.jwt.claim.sub',member_two::text,true);
  perform pg_temp.expect_denied(format(
    'select public.locker_guestbook_submit(%L::uuid,%L::uuid,%L,%L)',
    locker,gen_random_uuid(),'new entry','group'));
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform pg_temp.expect_denied(format('select public.locker_album_upload_scope(%L::uuid)',locker));
  perform pg_temp.expect_denied(format(
    'select public.locker_album_store_verified(%L::uuid,%L::uuid,%L::uuid,%L::uuid,decode(''01'',''hex''),decode(''02'',''hex''))',
    locker,owner,locker,gen_random_uuid()));
  perform pg_temp.expect_denied(format(
    'select public.locker_door_photo_scope(%L::uuid,1)',locker));
  perform pg_temp.expect_denied(format(
    'select public.locker_door_photo_store(%L::uuid,%L::uuid,%L::uuid,1,decode(''01'',''hex''),decode(''02'',''hex''))',
    locker,owner,gen_random_uuid()));
  perform pg_temp.expect_denied(format(
    'select public.locker_invite_create(%L::uuid,%L::uuid)',locker,outsider));
  perform pg_temp.expect_denied(format(
    'select public.locker_invite_decide(%L::uuid,%L::uuid,%L)',locker,invite_one,'reject'));
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform pg_temp.expect_denied(format(
    'select public.locker_invite_request(%L)',repeat('a',64)));
  perform set_config('request.jwt.claim.sub',owner::text,true);
  perform pg_temp.expect_denied(format(
    'select public.locker_member_name_save(%L::uuid,%L::uuid,%L::uuid,%L)',
    locker,member,membership,'member'));
  perform pg_temp.expect_denied(format(
    'select public.locker_lifecycle_set(%L::uuid,90,%L::uuid)',locker,gen_random_uuid()));
  perform pg_temp.expect_denied(format(
    'select public.locker_album_rename(%L::uuid,%L::uuid,%L)',locker,album_one,'renamed'));
  perform pg_temp.expect_denied(format(
    'select public.locker_album_decide(%L::uuid,%L::uuid,%L)',locker,album_pending,'approve'));
  if not exists(
    select 1 from jsonb_array_elements(public.locker_list()) as listed(value)
    where listed.value->>'id'=locker::text
  ) then raise exception 'read-only locker disappeared from owner list during grace'; end if;

  result:=public.locker_invite_revoke(locker,invite_one);
  if result->>'status'<>'revoked' then raise exception 'read-only invite revocation failed'; end if;
  result:=public.locker_invite_revoke(locker,invite_token);
  if result->>'status'<>'revoked' then raise exception 'read-only issued invite cancellation failed'; end if;
  perform set_config('request.jwt.claim.sub',member::text,true);
  result:=public.locker_guestbook_delete(locker,guest_one);
  if result->>'ok'<>'true' then raise exception 'read-only author content deletion failed'; end if;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  result:=public.locker_personal_letter_delete(locker,letter_one,1);
  if result->>'deleted'<>'true' then raise exception 'read-only owner content deletion failed'; end if;
  result:=public.locker_album_decide(locker,album_one,'delete');
  if result->>'status'<>'deleted' then raise exception 'read-only album deletion failed'; end if;
  result:=public.locker_diary_unpublish(locker,1);
  if result->>'version'<>'2' then raise exception 'read-only unpublish failed'; end if;
  result:=public.locker_diary_unpublish_entry(locker,diary_entry_two,1);
  if result->>'version'<>'2' or result->>'publishedRevision' is not null then
    raise exception 'read-only entry unpublish failed';
  end if;
  result:=public.locker_diary_delete_entry(locker,diary_entry,2);
  if result->>'deleted'<>'true' then raise exception 'read-only diary entry deletion failed'; end if;
  result:=public.locker_remove_member(locker,member);
  if result->>'role'<>'owner' or exists(select 1 from locker_private.memberships
    where locker_id=locker and user_id=member) then
    raise exception 'read-only member removal failed';
  end if;

  update locker_private.locker_lifecycle set grace_ends_at=clock_timestamp()-interval '1 second'
  where locker_id=locker;
  if locker_private.lifecycle_state(locker)<>'expired' then raise exception 'grace end transition failed'; end if;
  if public.locker_list()<>'[]'::jsonb then raise exception 'expired locker remained in owner list'; end if;

  reads:=array[
    format('select public.locker_lifecycle_status(%L::uuid)',locker),
    format('select public.locker_read(%L::uuid)',locker),
    format('select public.locker_common_letter_draft_list(%L::uuid)',locker),
    format('select public.locker_common_letter_draft_read(%L::uuid,%L::uuid)',locker,gen_random_uuid()),
    format('select public.locker_common_letter_list(%L::uuid)',locker),
    format('select public.locker_common_letter_read(%L::uuid,%L::uuid)',locker,gen_random_uuid()),
    format('select public.locker_personal_letter_draft_list(%L::uuid)',locker),
    format('select public.locker_personal_letter_draft_read(%L::uuid,%L::uuid)',locker,letter_two),
    format('select public.locker_personal_letter_draft_list_status(%L::uuid)',locker),
    format('select public.locker_personal_letter_draft_read_status(%L::uuid,%L::uuid)',locker,letter_two),
    format('select public.locker_personal_letter_list(%L::uuid)',locker),
    format('select public.locker_personal_letter_read(%L::uuid,%L::uuid)',locker,gen_random_uuid()),
    format('select public.locker_diary_read_draft(%L::uuid)',locker),
    format('select public.locker_diary_read(%L::uuid)',locker),
    format('select public.locker_diary_list_drafts(%L::uuid)',locker),
    format('select public.locker_diary_list_shared(%L::uuid)',locker),
    format('select public.locker_guestbook_list(%L::uuid,null,null)',locker),
    format('select public.locker_guestbook_list_v2(%L::uuid,null,null)',locker),
    format('select public.locker_guestbook_read(%L::uuid,%L::uuid)',locker,guest_two),
    format('select public.locker_album_list(%L::uuid)',locker),
    format('select public.locker_album_image(%L::uuid,%L::uuid,false)',locker,album_two),
    format('select public.locker_album_owner_shared(%L::uuid)',locker),
    format('select public.locker_album_named_list(%L::uuid,false)',locker),
    format('select public.locker_door_photo_read(%L::uuid,1)',locker),
    format('select public.locker_door_photo_receipt(%L::uuid,%L::uuid)',locker,request_id),
    format('select public.locker_member_names(%L::uuid)',locker),
    format('select public.locker_invite_list(%L::uuid)',locker),
    format('select public.locker_invite_page(%L::uuid,false,null,null)',locker)
  ];
  foreach sql_statement in array reads loop
    perform pg_temp.expect_denied(sql_statement);
  end loop;

  perform set_config('request.jwt.claim.sub',member_two::text,true);
  foreach sql_statement in array reads loop
    perform pg_temp.expect_denied(sql_statement);
  end loop;
  perform pg_temp.expect_denied(format(
    'select public.locker_guestbook_submit(%L::uuid,%L::uuid,%L,%L)',
    locker,gen_random_uuid(),'expired entry','group'));
  perform pg_temp.expect_denied(format(
    'select public.locker_diary_save_entry(%L::uuid,null,current_date,%L,%L,0)',
    locker,'expired title','expired body'));
  perform pg_temp.expect_denied(format(
    'select public.locker_diary_publish_entry(%L::uuid,%L::uuid,2)',
    locker,diary_entry_two));
  perform set_config('request.jwt.claim.sub',owner::text,true);
  result:=public.locker_diary_unpublish_entry(locker,diary_entry_two,2);
  if result->>'unpublished'<>'true' then raise exception 'expired unpublish exception failed'; end if;
  result:=public.locker_diary_delete_entry(locker,diary_entry_two,2);
  if result->>'deleted'<>'true' then raise exception 'expired diary content deletion failed'; end if;
  perform pg_temp.expect_denied(format('select public.locker_album_upload_scope(%L::uuid)',locker));
  perform pg_temp.expect_denied(format(
    'select public.locker_album_store_verified(%L::uuid,%L::uuid,%L::uuid,%L::uuid,decode(''01'',''hex''),decode(''02'',''hex''))',
    locker,owner,locker,gen_random_uuid()));
  perform pg_temp.expect_denied(format(
    'select public.locker_door_photo_store(%L::uuid,%L::uuid,%L::uuid,1,decode(''01'',''hex''),decode(''02'',''hex''))',
    locker,owner,gen_random_uuid()));

  result:=public.locker_guestbook_delete(locker,guest_two);
  if result->>'ok'<>'true' then raise exception 'expired author deletion failed'; end if;
  perform set_config('request.jwt.claim.sub',owner::text,true);
  result:=public.locker_invite_revoke(locker,invite_two);
  if result->>'status'<>'revoked' then raise exception 'expired invite revocation failed'; end if;
  result:=public.locker_personal_letter_delete(locker,letter_two,1);
  if result->>'deleted'<>'true' then raise exception 'expired owner content deletion failed'; end if;
  result:=public.locker_album_decide(locker,album_two,'delete');
  if result->>'status'<>'deleted' then raise exception 'expired album deletion failed'; end if;
  result:=public.locker_door_photo_remove(locker,1);
  if (result->>'revision')::integer<>2 then raise exception 'expired door photo deletion failed'; end if;
  result:=public.locker_remove_member(locker,member_two);
  if result->>'removed'<>'true' then raise exception 'expired member removal acknowledgement failed'; end if;
  if exists(select 1 from locker_private.memberships where locker_id=locker and user_id=member_two) then
    raise exception 'expired member removal did not revoke access';
  end if;

  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform pg_temp.expect_denied(format(
    'select public.locker_lifecycle_delete(%L::uuid,%L::uuid)',locker,gen_random_uuid()));
  perform set_config('request.jwt.claim.sub',owner::text,true);
  result:=public.locker_lifecycle_delete(locker,request_id);
  if result->>'deleted'<>'true' or result->>'idempotent'<>'false' then
    raise exception 'owner delete receipt was not created';
  end if;
  result:=public.locker_lifecycle_delete(locker,request_id);
  if result->>'idempotent'<>'true' then raise exception 'delete receipt retry was not idempotent'; end if;

  if exists(select 1 from locker_private.lockers where id=locker)
    or exists(select 1 from locker_private.locker_lifecycle where locker_id=locker)
    or exists(select 1 from locker_private.drafts where locker_id=locker)
    or exists(select 1 from locker_private.shared_snapshots where locker_id=locker)
    or exists(select 1 from locker_private.guestbook_entries where locker_id=locker)
    or exists(select 1 from locker_private.album_photos where locker_id=locker) then
    raise exception 'locker-owned data did not cascade';
  end if;
  if not exists(select 1 from locker_private.locker_deletion_receipts where id=request_id) then
    raise exception 'deletion receipt did not survive locker cascade';
  end if;
  raise notice 'PASS lifecycle defaults, all read guards, write denials, read-only/expired controls, cascade and receipt idempotency';
end $$;
