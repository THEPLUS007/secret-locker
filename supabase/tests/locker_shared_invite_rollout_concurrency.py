"""Disposable PostgreSQL only. Both clients contend for one locker/account."""
from concurrent.futures import ThreadPoolExecutor
from json import loads
from subprocess import run
from sys import argv
from threading import Barrier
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
finally:
    as_user(owner, f"public.locker_lifecycle_delete('{locker}','{uuid4()}')")
    sql("drop schema shared_invite_rollout_fixture cascade;")
