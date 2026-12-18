"""Run on a disposable PostgreSQL database after migrations.

Usage: python3 locker_album_concurrency.py psql <connection options>
The command must accept SQL through stdin and connect as a local test admin.
"""
from concurrent.futures import ThreadPoolExecutor
from subprocess import run
from sys import argv
from threading import Barrier

locker = "20000000-0000-4000-8000-000000000079"
owner = "10000000-0000-4000-8000-000000000078"
member = "10000000-0000-4000-8000-000000000079"
period = "30000000-0000-4000-8000-000000000079"
config = '{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}'


def sql(statement, check=True):
    return run([*argv[1:], "-XqAt", "-v", "ON_ERROR_STOP=1"], input=statement,
               text=True, capture_output=True, check=check)


def submit(request_id, pause=False):
    hold = "select pg_sleep(.5);" if pause else ""
    return f"""begin;
    set local role service_role;
    select public.locker_album_store_verified('{locker}','{member}','{period}',
        {request_id},decode('01','hex'),decode('02','hex'));
    {hold}
    commit;"""


setup = f"""
begin;
insert into auth.users(id,aud,role) values
  ('{owner}','authenticated','authenticated'),('{member}','authenticated','authenticated');
insert into locker_private.lockers(id,owner_id) values ('{locker}','{owner}');
insert into locker_private.shared_snapshots values ('{locker}',1,'{config}');
insert into locker_private.memberships(locker_id,user_id,membership_instance_id)
  values ('{locker}','{member}','{period}');
commit;
"""
sql(setup)
try:
    for _ in range(49):
        sql(submit("gen_random_uuid()"))
    gate = Barrier(2)

    def attempt(_):
        gate.wait()
        return sql(submit("gen_random_uuid()", pause=True), check=False)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert sum(result.returncode == 0 for result in results) == 1, results
    assert any(result.returncode != 0 and "album full" in result.stderr for result in results), results
    result = sql(f"select count(*) from locker_private.album_photos where locker_id='{locker}' and status='pending';")
    assert result.stdout.strip() == "50", result
    print("PASS: two concurrent writes at 49 slots accept exactly one, leaving 50 stored photos")
finally:
    sql(f"delete from locker_private.lockers where id='{locker}'; delete from auth.users where id in ('{owner}','{member}');")
