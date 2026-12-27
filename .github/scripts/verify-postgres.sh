#!/usr/bin/env bash
set -euo pipefail

if (($# == 0)); then
  echo "Usage: bash .github/scripts/verify-postgres.sh <psql command and connection arguments>" >&2
  exit 2
fi

psql_command=("$@")
db() {
  "${psql_command[@]}" -XqAt -v ON_ERROR_STOP=1 "$@"
}

db <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users(id uuid primary key,aud text,role text);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid
$$;
grant usage on schema auth to authenticated,anon,service_role;
SQL

for migration in supabase/migrations/*.sql; do
  if [[ "$(basename "$migration")" == "20261224120000_locker_lifecycle.sql" ]]; then
    break
  fi
  printf 'Apply %s\n' "$migration"
  db < "$migration"
done

db <<'SQL'
insert into auth.users(id,aud,role)
values ('90000000-0000-4000-8000-000000000001','authenticated','authenticated');
insert into locker_private.lockers(id,owner_id)
values ('90000000-0000-4000-8000-000000000002','90000000-0000-4000-8000-000000000001');
insert into locker_private.drafts(locker_id,revision,config)
values ('90000000-0000-4000-8000-000000000002',1,
  '{"title":"migration-backfill","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}');
insert into locker_private.diary_drafts(locker_id,id,revision,version,title,body)
values ('90000000-0000-4000-8000-000000000002',
  '90000000-0000-4000-8000-000000000003',2,2,'기존 일기','기존 본문');
insert into locker_private.diary_publications(locker_id,revision,title,body)
values ('90000000-0000-4000-8000-000000000002',2,'기존 공개 일기','기존 공개 본문');
SQL

printf 'Apply %s\n' supabase/migrations/20261224120000_locker_lifecycle.sql
db < supabase/migrations/20261224120000_locker_lifecycle.sql
db <<'SQL'
do $$
declare lifecycle locker_private.locker_lifecycle%rowtype;
begin
  select * into lifecycle from locker_private.locker_lifecycle
  where locker_id='90000000-0000-4000-8000-000000000002';
  if not found or lifecycle.retention_days<>365
    or lifecycle.expires_at not between lifecycle.created_at+interval '364 days'
      and lifecycle.created_at+interval '366 days'
    or abs(extract(epoch from (lifecycle.grace_ends_at-lifecycle.expires_at-interval '30 days')))>2
    or not exists(select 1 from locker_private.drafts
      where locker_id='90000000-0000-4000-8000-000000000002' and revision=1) then
    raise exception 'existing locker lifecycle backfill or data preservation failed';
  end if;
end $$;
SQL
echo "PASS migration backfills existing lockers from rollout and preserves draft data"

# Historical fixtures that issue recipient-bound invites run before issuance retires.
uses_targeted_issuance() {
  case "${1##*/}" in
    locker_invite_permissions.sql|locker_common_letter_permissions.sql|locker_personal_letter_permissions.sql|locker_diary_permissions.sql|locker_guestbook_permissions.sql) return 0 ;;
    *) return 1 ;;
  esac
}

for migration in supabase/migrations/*.sql; do
  if [[ "$(basename "$migration")" > "20261224120000_locker_lifecycle.sql" ]]; then
    if [[ "${migration##*/}" == "20261227010000_locker_shared_invites.sql" ]]; then
      for test_file in supabase/tests/*.sql; do
        if uses_targeted_issuance "$test_file"; then
          printf 'Run legacy fixture before shared invitations: %s\n' "$test_file"
          db < "$test_file"
        fi
      done
      db < supabase/tests/shared-invite-rollout/before.sql
    fi
    printf 'Apply %s\n' "$migration"
    db < "$migration"
  fi
done

db < supabase/tests/shared-invite-rollout/after.sql
echo "PASS shared-invite migration keeps legacy data and verifies account-only deletion of request names"

db <<'SQL'
do $$
declare v_entry_id uuid := '90000000-0000-4000-8000-000000000003';
begin
  if not exists(
    select 1 from locker_private.diary_drafts d
    where locker_id='90000000-0000-4000-8000-000000000002'
      and d.id=v_entry_id and is_legacy and entry_date=current_date
      and date_is_migration_date
      and revision=2 and title='기존 일기' and body='기존 본문'
  ) or not exists(
    select 1 from locker_private.diary_publications p
    where locker_id='90000000-0000-4000-8000-000000000002'
      and p.entry_id=v_entry_id and revision=2
      and entry_date=current_date and date_is_migration_date
      and title='기존 공개 일기' and body='기존 공개 본문'
  ) then
    raise exception 'legacy diary content, publication or migrated date was not preserved';
  end if;
end $$;
SQL
echo "PASS diary entry migration preserves legacy content, publication and date snapshot"

for test_file in supabase/tests/*.sql; do
  if uses_targeted_issuance "$test_file"; then continue; fi
  printf 'Run %s\n' "$test_file"
  db < "$test_file"
done

python3 supabase/tests/locker_album_concurrency.py "${psql_command[@]}"
python3 supabase/tests/locker_lifecycle_concurrency.py "${psql_command[@]}"
python3 supabase/tests/locker_diary_publication_concurrency.py "${psql_command[@]}"
python3 supabase/tests/locker_shared_invite_rollout_concurrency.py "${psql_command[@]}"
