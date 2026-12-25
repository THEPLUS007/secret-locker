"""Verify publication-date uniqueness and concurrent conflict recovery in disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from json import loads
from subprocess import run
from sys import argv
from threading import Barrier
from uuid import uuid4

if len(argv) < 2:
    raise SystemExit("Usage: python3 locker_diary_publication_concurrency.py <psql command and connection options>")

psql = argv[1:]
owner = str(uuid4())
member = str(uuid4())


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


def as_owner(statement, check=True):
    return sql(
        f"""begin;
        set local role authenticated;
        set local request.jwt.claim.sub = '{owner}';
        {statement}
        commit;""",
        check=check,
    )


def publish(locker, entry, version, check=True):
    return as_owner(
        f"select public.locker_diary_publish_entry('{locker}','{entry}',{version});",
        check=check,
    )


def entry_id(result):
    return loads(result.stdout.strip().splitlines()[-1])["id"]


locker = None
try:
    sql(
        f"""insert into auth.users(id,aud,role) values
          ('{owner}','authenticated','authenticated'),
          ('{member}','authenticated','authenticated');"""
    )
    created = as_owner("select public.locker_create_with_retention(365);")
    locker = created.stdout.strip().splitlines()[-1]
    sql(
        f"insert into locker_private.memberships(locker_id,user_id) values ('{locker}','{member}');"
    )

    original = entry_id(as_owner(
        f"select public.locker_diary_save_entry('{locker}',null,'2026-12-24',"
        "'기존 공개본','기존 본문',0);"
    ))
    publish(locker, original, 1)
    as_owner(
        f"select public.locker_diary_save_entry('{locker}','{original}','2026-12-25',"
        "'이동한 초안','새 초안 본문',2);"
    )
    contender = entry_id(as_owner(
        f"select public.locker_diary_save_entry('{locker}',null,'2026-12-24',"
        "'충돌 후보','충돌 후보 본문',0);"
    ))

    conflict = publish(locker, contender, 1, check=False)
    assert conflict.returncode != 0 and "diary publication date already exists" in conflict.stderr, conflict.stderr
    snapshot = loads(sql(
        "select jsonb_build_object('date',entry_date::text,'title',title,'body',body) "
        f"from locker_private.diary_publications where locker_id='{locker}' "
        f"and entry_id='{original}';"
    ).stdout.strip())
    assert snapshot == {"date": "2026-12-24", "title": "기존 공개본", "body": "기존 본문"}, snapshot
    assert sql(
        "select not exists(select 1 from locker_private.diary_publications "
        f"where locker_id='{locker}' and entry_id='{contender}');"
    ).stdout.strip() == "t"

    gate = Barrier(3)

    def concurrent_publish(entry, version):
        gate.wait()
        return publish(locker, entry, version, check=False)

    with ThreadPoolExecutor(max_workers=2) as pool:
        moving = pool.submit(concurrent_publish, original, 3)
        colliding = pool.submit(concurrent_publish, contender, 1)
        gate.wait()
        moving_result = moving.result(timeout=30)
        colliding_result = colliding.result(timeout=30)

    assert moving_result.returncode == 0, moving_result.stderr
    if colliding_result.returncode:
        assert "diary publication date already exists" in colliding_result.stderr, colliding_result.stderr
        publish(locker, contender, 1)

    member_read = sql(
        f"""begin;
        set local role authenticated;
        set local request.jwt.claim.sub = '{member}';
        select public.locker_diary_list_shared('{locker}');
        commit;"""
    )
    member_rows = loads(member_read.stdout.strip().splitlines()[-1])
    assert len(member_rows) == 2 and len({row["date"] for row in member_rows}) == 2, member_rows
    assert {(row["date"], row["title"], row["body"]) for row in member_rows} == {
        ("2026-12-25", "이동한 초안", "새 초안 본문"),
        ("2026-12-24", "충돌 후보", "충돌 후보 본문"),
    }, member_rows
    print("PASS concurrent diary publications preserve unique dates, retain conflicting snapshots and allow retry")
finally:
    if locker:
        sql(
            f"delete from locker_private.lockers where id='{locker}';"
        )
    sql(f"delete from auth.users where id in ('{owner}','{member}');")
