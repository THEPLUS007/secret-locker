begin;

-- At most three timestamps per locker. Deleting the locker removes its window.
create table locker_private.album_upload_windows (
  locker_id uuid primary key references locker_private.lockers(id) on delete cascade,
  attempts timestamptz[] not null check (cardinality(attempts) <= 3)
);
alter table locker_private.album_upload_windows enable row level security;
revoke all on locker_private.album_upload_windows from public, anon, authenticated, service_role;

-- Replace the existing admission RPC so the old and new media handlers both
-- go through the limiter. Only an admitted response carries caller and period.
create or replace function public.locker_album_upload_scope(p_locker_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := locker_private.caller_id();
  v_period uuid;
  v_now timestamptz;
  v_attempts timestamptz[];
  v_retry_after integer;
begin
  if locker_private.album_member(p_locker_id,v_user) is null then
    raise exception using errcode='42501',message='album unavailable';
  end if;

  -- Serialize with other uploads, publishing and membership changes.
  perform 1 from locker_private.lockers where id=p_locker_id for update;
  v_period := locker_private.album_member(p_locker_id,v_user);
  if v_period is null then
    raise exception using errcode='42501',message='album unavailable';
  end if;

  v_now := clock_timestamp();
  select attempts into v_attempts
    from locker_private.album_upload_windows where locker_id=p_locker_id;
  select coalesce(array_agg(value order by value),array[]::timestamptz[])
    into v_attempts
    from unnest(v_attempts) as recent(value)
    where value > v_now - interval '60 seconds';

  if cardinality(v_attempts) >= 3 then
    v_retry_after := least(60,greatest(1,ceil(extract(epoch from
      (v_attempts[1] + interval '60 seconds' - v_now)))::integer));
    return jsonb_build_object('retryAfter',v_retry_after);
  end if;

  insert into locker_private.album_upload_windows(locker_id,attempts)
    values(p_locker_id,array_append(v_attempts,v_now))
    on conflict (locker_id) do update set attempts=excluded.attempts;

  return jsonb_build_object('admitted',true,'authorId',v_user,'periodId',v_period);
end;
$$;

commit;
