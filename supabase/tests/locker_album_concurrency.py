"""Run on a disposable PostgreSQL database after migrations.

Usage: python3 locker_album_concurrency.py psql <connection options>
The command must accept SQL through stdin and connect as a local test admin.
"""
from concurrent.futures import ThreadPoolExecutor
from json import loads
from subprocess import run
from sys import argv
from threading import Barrier

locker = "20000000-0000-4000-8000-000000000079"
owner = "10000000-0000-4000-8000-000000000078"
member = "10000000-0000-4000-8000-000000000079"
period = "30000000-0000-4000-8000-000000000079"
peer = "10000000-0000-4000-8000-000000000080"
outsider = "10000000-0000-4000-8000-000000000084"
config = '{"title":"합성","albumTitle":"사진첩","theme":"paper","nameplate":"","clothes":false,"cap":false,"visibility":{"letter":true,"album":true,"guest":true,"diary":true}}'


def sql(statement, check=True):
    return run([*argv[1:], "-XqAt", "-v", "ON_ERROR_STOP=1"], input=statement,
               text=True, capture_output=True, check=check)


def submit(request_id, pause=False, account=member):
    upload_period = locker if account == owner else period
    hold = "select pg_sleep(.5);" if pause else ""
    return f"""begin;
    set local role service_role;
    select public.locker_album_store_verified('{locker}','{account}','{upload_period}',
        {request_id},decode('01','hex'),decode('02','hex'));
    {hold}
    commit;"""


def admit(account, hold=False):
    pause = "select pg_sleep(.2);" if hold else ""
    return f"""begin;
    set local role authenticated;
    set local request.jwt.claim.sub = '{account}';
    select public.locker_album_upload_scope('{locker}');
    {pause}
    commit;"""


setup = f"""
begin;
insert into auth.users(id,aud,role) values
  ('{owner}','authenticated','authenticated'),('{member}','authenticated','authenticated'),
  ('{peer}','authenticated','authenticated');
insert into locker_private.lockers(id,owner_id) values ('{locker}','{owner}');
insert into locker_private.shared_snapshots values ('{locker}',1,'{config}');
insert into locker_private.memberships(locker_id,user_id,membership_instance_id)
  values ('{locker}','{member}','{period}'),('{locker}','{peer}',gen_random_uuid());
commit;
"""
sql(setup)
try:
    blocked = sql(admit(outsider), check=False)
    assert blocked.returncode != 0 and "album unavailable" in blocked.stderr
    assert sql("select count(*) from locker_private.album_upload_windows;").stdout.strip() == "0"
    assert sql("""select not has_table_privilege(
        'authenticated','locker_private.album_upload_windows','SELECT, INSERT, UPDATE, DELETE')
        and has_function_privilege('authenticated','public.locker_album_upload_scope(uuid)','EXECUTE');""").stdout.strip() == "t"

    admission_gate = Barrier(4)

    def upload_scope(account):
        admission_gate.wait()
        return loads(sql(admit(account, hold=True)).stdout.strip())

    with ThreadPoolExecutor(max_workers=4) as pool:
        decisions = list(pool.map(upload_scope, (owner, peer, member, owner)))
    assert sum(decision.get("admitted") is True for decision in decisions) == 3, decisions
    delays = [decision["retryAfter"] for decision in decisions if "retryAfter" in decision]
    assert len(delays) == 1 and 1 <= delays[0] <= 60, decisions
    sql(f"""update locker_private.album_upload_windows set attempts=array[
        clock_timestamp()-interval '61 seconds',
        clock_timestamp()-interval '2 seconds',
        clock_timestamp()-interval '1 second'] where locker_id='{locker}';""")
    assert loads(sql(admit(member)).stdout.strip())["admitted"] is True
    assert "retryAfter" in loads(sql(admit(peer)).stdout.strip())
    sql(f"update locker_private.shared_snapshots set config=jsonb_set(config,'{{visibility,album}}','false') where locker_id='{locker}';")
    blocked = sql(admit(member), check=False)
    assert blocked.returncode != 0 and "album unavailable" in blocked.stderr
    sql(f"update locker_private.shared_snapshots set config=jsonb_set(config,'{{visibility,album}}','true') where locker_id='{locker}';")
    sql(f"delete from locker_private.memberships where locker_id='{locker}' and user_id='{peer}';")
    blocked = sql(admit(peer), check=False)
    assert blocked.returncode != 0 and "album unavailable" in blocked.stderr
    print("PASS: owner and members share 3 admissions in a rolling 60s window, concurrent fourth denied, expired slot returns, hidden album and removed member denied")

    for _ in range(49):
        sql(submit("gen_random_uuid()"))
    gate = Barrier(2)

    def attempt(account):
        gate.wait()
        return sql(submit("gen_random_uuid()", pause=True, account=account), check=False)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, (owner, member)))
    assert sum(result.returncode == 0 for result in results) == 1, results
    assert any(result.returncode != 0 and "album full" in result.stderr for result in results), results
    result = sql(f"select count(*) from locker_private.album_photos where locker_id='{locker}' and status in ('pending','approved');")
    assert result.stdout.strip() == "50", result
    print("PASS: concurrent owner and member writes at 49 slots accept exactly one, leaving 50 stored photos")
finally:
    sql(f"delete from locker_private.lockers where id='{locker}'; delete from auth.users where id in ('{owner}','{member}','{peer}');")
