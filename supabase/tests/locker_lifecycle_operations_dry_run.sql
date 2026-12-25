-- Synthetic-only candidate timing check; this never sends mail or deletes data.
begin;

do $$
declare
  owner uuid := '68000000-0000-4000-8000-000000000001';
  locker_30 uuid;
  locker_7 uuid;
  locker_grace uuid;
  locker_expired uuid;
  anchor timestamptz := clock_timestamp();
  expiry_30 timestamptz := anchor+interval '30 days';
  expiry_7 timestamptz := anchor+interval '7 days';
  expiry_grace timestamptz := anchor-interval '1 day';
  expiry_expired timestamptz := anchor-interval '31 days';
  candidate_count integer;
begin
  insert into auth.users(id,aud,role)
  values(owner,'authenticated','authenticated')
  on conflict(id) do update set aud='authenticated',role='authenticated';
  perform set_config('request.jwt.claim.sub',owner::text,true);

  locker_30:=public.locker_create_with_retention(30);
  locker_7:=public.locker_create_with_retention(30);
  locker_grace:=public.locker_create_with_retention(30);
  locker_expired:=public.locker_create_with_retention(30);
  update locker_private.locker_lifecycle
  set expires_at=case locker_id
      when locker_30 then expiry_30
      when locker_7 then expiry_7
      when locker_grace then expiry_grace
      when locker_expired then expiry_expired
    end,
    grace_ends_at=case locker_id
      when locker_grace then anchor+interval '29 days'
      when locker_expired then anchor-interval '1 day'
      else case locker_id when locker_30 then expiry_30 when locker_7 then expiry_7 end+interval '30 days'
    end
  where locker_id in (locker_30,locker_7,locker_grace,locker_expired);

  with candidates as (
    select locker_id,30 as reminder_days
    from locker_private.locker_lifecycle
    where locker_id in (locker_30,locker_7,locker_grace,locker_expired)
      and expires_at>anchor+interval '29 days'
      and expires_at<=anchor+interval '30 days'
    union all
    select locker_id,7
    from locker_private.locker_lifecycle
    where locker_id in (locker_30,locker_7,locker_grace,locker_expired)
      and expires_at>anchor+interval '6 days'
      and expires_at<=anchor+interval '7 days'
  )
  select count(*) into candidate_count from candidates;

  if candidate_count<>2
    or not exists(select 1 from locker_private.locker_lifecycle
      where locker_id=locker_30 and expires_at=expiry_30
        and expires_at>anchor+interval '29 days' and expires_at<=anchor+interval '30 days')
    or not exists(select 1 from locker_private.locker_lifecycle
      where locker_id=locker_7 and expires_at=expiry_7
        and expires_at>anchor+interval '6 days' and expires_at<=anchor+interval '7 days')
    or exists(select 1 from locker_private.locker_lifecycle
      where locker_id in (locker_grace,locker_expired)
        and expires_at>anchor and expires_at<=anchor+interval '30 days') then
    raise exception 'synthetic 30/7-day reminder dry-run selected an incorrect lifecycle set';
  end if;

  if (select count(*) from locker_private.locker_deletion_receipts
      where locker_id_hash in (md5(locker_30::text),md5(locker_7::text),
        md5(locker_grace::text),md5(locker_expired::text)))<>0 then
    raise exception 'reminder dry-run unexpectedly created a deletion receipt';
  end if;
  raise notice 'PASS synthetic reminder dry-run selects only the 30-day and 7-day active windows; no send or purge';
end $$;

rollback;
