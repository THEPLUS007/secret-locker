-- TEST ONLY: synthetic UUIDs, no pre-existing rows are modified.
-- Run only on secret-locker-test (cejcrusmehhngqvcqcgs).
-- All fixture inserts and deletes are inside one transaction, ending ROLLBACK.
BEGIN;
DO $ops_fixture$
DECLARE
  v_a uuid:=gen_random_uuid();
  v_b uuid:=gen_random_uuid();
  v_active uuid;
  v_expired uuid;
  v_owned uuid;
  v_member uuid;
  v_photo uuid:=gen_random_uuid();
  v_guest uuid:=gen_random_uuid();
  v_letter uuid:=gen_random_uuid();
  v_exp_req uuid:=gen_random_uuid();
  v_acc_req uuid:=gen_random_uuid();
  v_guard uuid:=gen_random_uuid();
  v_now timestamptz;
  v_deleted integer;
  v_probe boolean:=false;
  v_draft jsonb:='{"title":"synthetic operations test","albumTitle":"test","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}';
BEGIN
  -- No ON CONFLICT: even a UUID collision aborts instead of modifying any existing record.
  INSERT INTO auth.users(id,aud,role) VALUES
    (v_a,'authenticated','authenticated'),(v_b,'authenticated','authenticated');
  PERFORM set_config('request.jwt.claim.sub',v_a::text,true);
  v_active:=public.locker_create_with_retention(365);
  v_expired:=public.locker_create_with_retention(30);
  PERFORM public.locker_save_draft(v_active,v_draft,0);
  PERFORM public.locker_publish(v_active,1);
  PERFORM public.locker_save_draft(v_expired,v_draft,0);
  PERFORM public.locker_publish(v_expired,1);
  INSERT INTO locker_private.memberships(locker_id,user_id)
    VALUES(v_active,v_b) RETURNING membership_instance_id INTO v_member;
  INSERT INTO locker_private.album_photos(locker_id,id,author_id,membership_instance_id,request_id,status,original,preview,title)
    VALUES(v_active,v_photo,v_b,v_member,gen_random_uuid(),'approved',decode('01','hex'),decode('02','hex'),'synthetic B photo');
  INSERT INTO locker_private.guestbook_entries(locker_id,id,body,visibility,author_membership_id)
    VALUES(v_active,v_guest,'synthetic B entry','group',v_member);
  INSERT INTO locker_private.personal_letter_drafts(locker_id,id,recipient_id,membership_instance_id,revision,title,body)
    VALUES(v_active,v_letter,v_b,v_member,1,'synthetic letter','synthetic body');
  PERFORM set_config('request.jwt.claim.sub',v_b::text,true);
  v_owned:=public.locker_create_with_retention(365);
  PERFORM public.locker_save_draft(v_owned,v_draft,0);
  -- TEST ONLY: probe the shortcomings of raw auth deletion then undo the nested subtransaction.
  BEGIN
    DELETE FROM auth.users WHERE id=v_b;
    IF EXISTS(SELECT 1 FROM locker_private.lockers WHERE id=v_owned)
      OR EXISTS(SELECT 1 FROM locker_private.memberships WHERE locker_id=v_active AND user_id=v_b)
      OR NOT EXISTS(SELECT 1 FROM locker_private.album_photos WHERE locker_id=v_active AND id=v_photo AND author_id=v_b)
      OR NOT EXISTS(SELECT 1 FROM locker_private.guestbook_entries WHERE locker_id=v_active AND id=v_guest)
      OR NOT EXISTS(SELECT 1 FROM locker_private.personal_letter_drafts WHERE locker_id=v_active AND id=v_letter AND recipient_id=v_b)
      OR EXISTS(SELECT 1 FROM locker_private.locker_deletion_receipts WHERE locker_id_hash=md5(v_owned::text))
    THEN RAISE EXCEPTION 'raw auth deletion evidence differed'; END IF;
    RAISE EXCEPTION USING ERRCODE='ZX001',MESSAGE='rollback deliberate probe';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN v_probe:=true;
  END;
  IF NOT v_probe OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=v_b)
    OR NOT EXISTS(SELECT 1 FROM locker_private.lockers WHERE id=v_owned)
  THEN RAISE EXCEPTION 'probe did not roll back'; END IF;
  -- TEST ONLY: manual expiry; set simulated dates for this generated fixture.
  UPDATE locker_private.locker_lifecycle
     SET expires_at=clock_timestamp()-interval '31 days',
         grace_ends_at=clock_timestamp()-interval '1 day'
   WHERE locker_id=v_expired;
  PERFORM set_config('request.jwt.claim.sub',v_a::text,true);
  IF locker_private.lifecycle_state(v_expired)<>'expired' THEN RAISE EXCEPTION 'expiry setup failed'; END IF;
  BEGIN
    PERFORM public.locker_read(v_expired);
    RAISE EXCEPTION 'expired locker was readable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  -- Lock and recheck the specific expired fixture. Active or extended lockers fail eligibility.
  PERFORM 1 FROM locker_private.lockers l JOIN locker_private.locker_lifecycle lc ON lc.locker_id=l.id
   WHERE l.id=v_expired AND l.owner_id=v_a AND lc.grace_ends_at<=clock_timestamp()
   FOR UPDATE OF l,lc;
  IF NOT FOUND THEN RAISE EXCEPTION 'target not expired'; END IF;
  IF EXISTS(SELECT 1 FROM locker_private.locker_lifecycle WHERE locker_id=v_active AND grace_ends_at<=clock_timestamp())
  THEN RAISE EXCEPTION 'active fixture incorrectly eligible'; END IF;
  v_now:=clock_timestamp();
  INSERT INTO locker_private.locker_deletion_receipts(id,locker_id_hash,owner_id_hash,reason,requested_at,completed_at,preserve_until)
   VALUES(v_exp_req,md5(v_expired::text),md5(v_a::text),'expired_purge',v_now,v_now,v_now+interval '365 days');
  DELETE FROM locker_private.lockers WHERE id=v_expired AND owner_id=v_a;
  GET DIAGNOSTICS v_deleted=ROW_COUNT;
  IF v_deleted<>1 OR EXISTS(SELECT 1 FROM locker_private.drafts WHERE locker_id=v_expired)
    OR EXISTS(SELECT 1 FROM locker_private.shared_snapshots WHERE locker_id=v_expired)
    OR EXISTS(SELECT 1 FROM locker_private.locker_lifecycle WHERE locker_id=v_expired)
    OR NOT EXISTS(SELECT 1 FROM locker_private.locker_deletion_receipts WHERE id=v_exp_req AND reason='expired_purge')
    OR NOT EXISTS(SELECT 1 FROM locker_private.lockers WHERE id=v_active AND owner_id=v_a)
  THEN RAISE EXCEPTION 'expired purge verification failed'; END IF;
  -- Simulate a narrowly approved right-erasure request for the three synthetic items only.
  -- Do not generalize this to automatic removal of all real shared content.
  DELETE FROM locker_private.album_photos WHERE locker_id=v_active AND id=v_photo AND author_id=v_b;
  GET DIAGNOSTICS v_deleted=ROW_COUNT; IF v_deleted<>1 THEN RAISE EXCEPTION 'photo target mismatch'; END IF;
  DELETE FROM locker_private.guestbook_entries WHERE locker_id=v_active AND id=v_guest AND author_membership_id=v_member;
  GET DIAGNOSTICS v_deleted=ROW_COUNT; IF v_deleted<>1 THEN RAISE EXCEPTION 'guestbook target mismatch'; END IF;
  DELETE FROM locker_private.personal_letter_drafts WHERE locker_id=v_active AND id=v_letter AND recipient_id=v_b;
  GET DIAGNOSTICS v_deleted=ROW_COUNT; IF v_deleted<>1 THEN RAISE EXCEPTION 'letter target mismatch'; END IF;
  -- Owner's own fixture: record the account-request receipt prior to targeted delete.
  v_now:=clock_timestamp();
  INSERT INTO locker_private.locker_deletion_receipts(id,locker_id_hash,owner_id_hash,reason,requested_at,completed_at,preserve_until)
   VALUES(v_acc_req,md5(v_owned::text),md5(v_b::text),'account_request',v_now,v_now,v_now+interval '365 days');
  DELETE FROM locker_private.lockers WHERE id=v_owned AND owner_id=v_b;
  GET DIAGNOSTICS v_deleted=ROW_COUNT; IF v_deleted<>1 THEN RAISE EXCEPTION 'owned locker target mismatch'; END IF;
  DELETE FROM auth.users WHERE id=v_b;
  GET DIAGNOSTICS v_deleted=ROW_COUNT; IF v_deleted<>1 THEN RAISE EXCEPTION 'account target mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM auth.users WHERE id=v_b)
    OR EXISTS(SELECT 1 FROM locker_private.memberships WHERE locker_id=v_active AND user_id=v_b)
    OR EXISTS(SELECT 1 FROM locker_private.album_photos WHERE locker_id=v_active AND id=v_photo)
    OR EXISTS(SELECT 1 FROM locker_private.guestbook_entries WHERE locker_id=v_active AND id=v_guest)
    OR EXISTS(SELECT 1 FROM locker_private.personal_letter_drafts WHERE locker_id=v_active AND id=v_letter)
    OR EXISTS(SELECT 1 FROM locker_private.lockers WHERE id=v_owned)
    OR NOT EXISTS(SELECT 1 FROM locker_private.lockers WHERE id=v_active AND owner_id=v_a)
    OR NOT EXISTS(SELECT 1 FROM locker_private.locker_deletion_receipts WHERE id=v_acc_req AND reason='account_request')
  THEN RAISE EXCEPTION 'bounded account erasure verification failed'; END IF;
  -- Receipt retention: only the generated due fixture is eligible.
  v_now:=clock_timestamp();
  INSERT INTO locker_private.locker_deletion_receipts(id,locker_id_hash,owner_id_hash,reason,requested_at,completed_at,preserve_until)
   VALUES(v_guard,md5(gen_random_uuid()::text),md5(v_b::text),'owner_delete',v_now-interval '366 days',v_now-interval '366 days',v_now-interval '1 day');
  DELETE FROM locker_private.locker_deletion_receipts WHERE id=v_guard AND preserve_until<=clock_timestamp();
  GET DIAGNOSTICS v_deleted=ROW_COUNT;
  IF v_deleted<>1 OR NOT EXISTS(SELECT 1 FROM locker_private.locker_deletion_receipts WHERE id=v_exp_req)
   OR NOT EXISTS(SELECT 1 FROM locker_private.locker_deletion_receipts WHERE id=v_acc_req)
  THEN RAISE EXCEPTION 'receipt cleanup verification failed'; END IF;
  RAISE NOTICE 'PASS synthetic raw-account residual probe, scoped expiry purge, scoped request erasure, receipt retention; no active fixture lost';
END
$ops_fixture$;
ROLLBACK;
