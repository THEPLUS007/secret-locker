"""Disposable PostgreSQL only. Both clients contend for one locker/account."""
from concurrent.futures import ThreadPoolExecutor
from json import loads
from subprocess import run
from sys import argv
from threading import Barrier
from time import monotonic, sleep
from uuid import UUID, uuid4

psql = argv[1:]
if not psql:
    raise SystemExit("Pass a local psql command")
owner = "92000000-0000-4000-8000-000000000001"
applicant = "92000000-0000-4000-8000-000000000006"


def sql(statement, *, required=True):
    result = run([*psql, "-XqAt", "-v", "ON_ERROR_STOP=1"], input=statement,
                 text=True, capture_output=True, timeout=30)
    if required and result.returncode:
        raise RuntimeError(result.stderr)
    return result


def as_user(who, statement, *, required=True):
    return sql(f"begin; set local role authenticated; set local request.jwt.claim.sub = '{who}';"
               f"select {statement}; commit;", required=required)


locker_raw, legacy = sql(
    "select locker,race_token from shared_invite_rollout_fixture.seed;"
).stdout.strip().split("|")
locker = UUID(locker_raw)
link = loads(as_user(owner, f"public.locker_invite_link_create('{locker}')").stdout)
shared = link["token"]
assert all(len(token) == 64 and set(token) <= set("0123456789abcdef") for token in (legacy, shared))
start = Barrier(2)


def compete(statement):
    start.wait(timeout=5)
    return as_user(applicant, statement, required=False)


def wait_for_db(predicate):
    deadline = monotonic() + 6
    while monotonic() < deadline:
        if sql(f"select {predicate};").stdout.strip() == "t":
            return
        sleep(0.05)
    raise AssertionError("Expected database synchronization was not observed")


def verify_revoke_crossing_expiry():
    who = "92000000-0000-4000-8000-000000000005"
    member = "92000000-0000-4000-8000-000000000002"
    link_id = UUID(link["id"])
    as_user(who, f"public.locker_invite_apply('{shared}','만료 경계')")
    application = UUID(sql(f"select id from locker_private.shared_invite_requests "
                           f"where link_id='{link_id}' and user_id='{who}';").stdout.strip())
    row = f"locker_private.shared_invite_links where id='{link_id}'"
    sql(f"update locker_private.shared_invite_links set "
        f"created_at=statement_timestamp()-interval '23 hours 59 minutes 50 seconds', "
        f"expires_at=statement_timestamp()+interval '10 seconds' where id='{link_id}';")
    revoke = f"public.locker_invite_link_revoke('{locker}','{link_id}')"
    with ThreadPoolExecutor(max_workers=2) as clients:
        blocker = clients.submit(sql, "begin; set local application_name='invite-expiry-blocker';"
                                 f"select id from locker_private.lockers where id='{locker}' for update;"
                                 f"select pg_sleep(greatest(0,extract(epoch from ("
                                 f"(select expires_at from {row})-clock_timestamp()))+0.2));commit;")
        wait_for_db("exists(select from pg_stat_activity where application_name='invite-expiry-blocker' "
                    "and wait_event='PgSleep')")
        attempt = clients.submit(sql, "begin; set local application_name='invite-expiry-revoke';"
                                 f"set local role authenticated; set local request.jwt.claim.sub='{owner}';"
                                 f"select {revoke};commit;", required=False)
        wait_for_db("exists(select from pg_stat_activity where application_name='invite-expiry-revoke' "
                    "and cardinality(pg_blocking_pids(pid))>0) "
                    f"and (select expires_at>clock_timestamp() from {row})")
        blocker.result(timeout=20)
        answer = attempt.result(timeout=20)
    assert answer.returncode and "invite unavailable" in answer.stderr
    already_expired = as_user(owner, revoke, required=False)
    assert already_expired.returncode and "invite unavailable" in already_expired.stderr
    assert sql(f"select revoked_at is null from {row};").stdout.strip() == "t"
    queue = loads(as_user(owner, f"public.locker_invite_queue('{locker}',false,null,null)").stdout)
    assert any(r["id"] == str(application) and r["status"] == "pending" for r in queue["rows"])
    accepted = as_user(owner, f"public.locker_invite_application_decide('{locker}','{application}','approve')")
    assert loads(accepted.stdout)["status"] == "approved"
    names = loads(as_user(member, f"public.locker_member_names('{locker}')").stdout)
    assert any(entry["name"] == "기존 이름" for entry in names)
    print("PASS revoke blocked across and after expiry; pending application stays approvable and membership survives")


try:
    with ThreadPoolExecutor(max_workers=2) as clients:
        jobs = [
            clients.submit(compete, f"public.locker_invite_request('{legacy}')"),
            clients.submit(compete, f"public.locker_invite_apply('{shared}','동시 신청')"),
        ]
        responses = [job.result(timeout=35) for job in jobs]
    assert sorted(result.returncode == 0 for result in responses) == [False, True]
    assert any("invite unavailable" in result.stderr for result in responses if result.returncode)
    queue = loads(as_user(owner, f"public.locker_invite_queue('{locker}',false,null,null)").stdout)
    contender = [row for row in queue["rows"] if row["status"] == "pending"
                 and (row["name"] == "동시 신청" or row["code"] == "00000006")]
    assert len(contender) == 1
    print("PASS legacy and shared simultaneous submissions admit exactly one pending request")
    verify_revoke_crossing_expiry()
finally:
    as_user(owner, f"public.locker_lifecycle_delete('{locker}','{uuid4()}')")
    sql("drop schema shared_invite_rollout_fixture cascade;")
