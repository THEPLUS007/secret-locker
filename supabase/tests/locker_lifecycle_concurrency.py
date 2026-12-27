"""Concurrent lifecycle operations against a disposable migrated PostgreSQL database."""
from concurrent.futures import ThreadPoolExecutor
from json import loads
from subprocess import PIPE, Popen, run
from sys import argv
from time import sleep
from uuid import uuid4

if len(argv) < 2:
    raise SystemExit("Usage: python3 locker_lifecycle_concurrency.py <psql command and connection options>")

psql = argv[1:]
owner = "91000000-0000-4000-8000-000000000001"
config = (
    """'{"title":"race","albumTitle":"표지","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":"""
    """{"letter":true,"album":true,"guest":true,"diary":true}}'::jsonb"""
)


def sql(statement, check=True):
    result = run(
        [*psql, "-XqAt", "-v", "ON_ERROR_STOP=1"],
        input=statement,
        text=True,
        capture_output=True,
        check=False,
        timeout=30,
    )
    if check and result.returncode:
        raise RuntimeError(result.stderr)
    return result


def new_locker():
    sql(
        f"insert into auth.users(id,aud,role) values ('{owner}','authenticated','authenticated') "
        "on conflict(id) do nothing;"
    )
    result = sql(
        f"select set_config('request.jwt.claim.sub','{owner}',false);"
        "select public.locker_create_with_retention(365);"
    )
    return result.stdout.strip().splitlines()[-1]


def save_draft(locker):
    sql(
        f"select set_config('request.jwt.claim.sub','{owner}',false);"
        f"select public.locker_save_draft('{locker}',{config},0);"
    )


def delete(locker, request_id):
    result = sql(
        f"select set_config('request.jwt.claim.sub','{owner}',false);"
        f"select public.locker_lifecycle_delete('{locker}','{request_id}');"
    )
    return loads(result.stdout.strip().splitlines()[-1])


def assert_deleted(locker):
    result = sql(
        "select not exists(select 1 from locker_private.lockers "
        f"where id='{locker}') and not exists(select 1 from locker_private.album_photos "
        f"where locker_id='{locker}') and not exists(select 1 from locker_private.drafts "
        f"where locker_id='{locker}');"
    )
    assert result.stdout.strip() == "t", result.stdout


def race(locker, operation):
    request_id = str(uuid4())
    process = Popen(
        [*psql, "-XqAt", "-v", "ON_ERROR_STOP=1"],
        stdin=PIPE,
        stdout=PIPE,
        stderr=PIPE,
        text=True,
        bufsize=1,
    )
    process.stdin.write(
        "begin;\n"
        f"select id from locker_private.lockers where id='{locker}' for update;\n"
        "\\echo LOCK_READY\n"
        f"select set_config('request.jwt.claim.sub','{owner}',true);\n"
        f"{operation}\n"
        "select pg_sleep(.6);\n"
        "commit;\n"
    )
    process.stdin.close()
    process.stdin = None  # communicate() must not flush the closed pipe.
    marker = False
    for line in process.stdout:
        if line.strip() == "LOCK_READY":
            marker = True
            break
    if not marker:
        stdout, stderr = process.communicate(timeout=10)
        raise RuntimeError(f"lock holder failed: {stdout}\n{stderr}")

    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_delete = pool.submit(delete, locker, request_id)
        holder_stdout, holder_stderr = process.communicate(timeout=15)
        assert process.returncode == 0, holder_stderr
        receipt = pending_delete.result(timeout=15)
    assert receipt["deleted"] is True and receipt["idempotent"] is False, receipt
    assert_deleted(locker)


try:
    draft_locker = new_locker()
    save_draft(draft_locker)
    race(
        draft_locker,
        f"select public.locker_save_draft('{draft_locker}',{config},1);",
    )
    print("PASS concurrent draft save then delete leaves no restored content")

    publish_locker = new_locker()
    save_draft(publish_locker)
    race(
        publish_locker,
        f"select public.locker_publish('{publish_locker}',1);",
    )
    print("PASS concurrent share then delete leaves no shared snapshot")

    upload_locker = new_locker()
    race(
        upload_locker,
        f"select public.locker_album_store_verified('{upload_locker}','{owner}',"
        f"'{upload_locker}','{uuid4()}',decode('01','hex'),decode('02','hex'));",
    )
    print("PASS concurrent Edge storage write then delete leaves no photo")

    extend_locker = new_locker()
    race(
        extend_locker,
        f"select public.locker_lifecycle_extend('{extend_locker}','{uuid4()}');",
    )
    print("PASS concurrent extension then delete leaves no lifecycle row")

    duplicate_locker = new_locker()
    duplicate_request = str(uuid4())
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = list(pool.map(
            lambda _: delete(duplicate_locker, duplicate_request),
            range(2),
        ))
    assert all(outcome["deleted"] is True for outcome in outcomes), outcomes
    assert sorted(outcome["idempotent"] for outcome in outcomes) == [False, True], outcomes
    assert_deleted(duplicate_locker)
    print("PASS simultaneous duplicate deletion returns one receipt and two acknowledgements")
finally:
    sql(f"delete from auth.users where id='{owner}';", check=False)
