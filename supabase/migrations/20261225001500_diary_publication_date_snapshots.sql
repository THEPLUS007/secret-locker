begin;

alter table locker_private.diary_publications
  add column entry_date date,
  add column date_is_migration_date boolean;

update locker_private.diary_publications p
set entry_date=d.entry_date,
    date_is_migration_date=d.date_is_migration_date
from locker_private.diary_drafts d
where d.locker_id=p.locker_id and d.id=p.entry_id;

alter table locker_private.diary_publications
  alter column entry_date set not null,
  alter column date_is_migration_date set not null;

create unique index diary_publications_locker_date_key
  on locker_private.diary_publications (locker_id,entry_date);

create or replace function public.locker_diary_publish(
  p_locker_id uuid,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_row locker_private.diary_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  select * into v_row from locker_private.diary_drafts
    where locker_id=p_locker_id and is_legacy for update;
  if not found or p_expected_version is distinct from v_row.version then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  insert into locker_private.diary_publications(
    locker_id,entry_id,entry_date,date_is_migration_date,revision,title,body
  ) values(
    p_locker_id,v_row.id,v_row.entry_date,v_row.date_is_migration_date,
    v_row.revision,v_row.title,v_row.body
  )
  on conflict(locker_id,entry_id) do update
    set entry_date=excluded.entry_date,
        date_is_migration_date=excluded.date_is_migration_date,
        revision=excluded.revision,title=excluded.title,body=excluded.body;
  update locker_private.diary_drafts set version=version+1
    where locker_id=p_locker_id and id=v_row.id;
  return locker_private.diary_legacy_json(p_locker_id,v_row.id);
exception when unique_violation then
  raise exception using errcode='22023',message='diary publication date already exists';
end;
$$;

create or replace function public.locker_diary_list_shared(p_locker_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_result jsonb;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  if not exists(select 1 from locker_private.memberships
    where locker_id=p_locker_id and user_id=v_uid) then
    raise exception using errcode='42501',message='diary unavailable';
  end if;
  select coalesce(jsonb_agg(row_data order by entry_date desc,id desc),'[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object('id',p.entry_id,'date',p.entry_date,
      'dateIsMigrationDate',p.date_is_migration_date,'title',p.title,'body',p.body,
      'revision',p.revision) as row_data,p.entry_date,p.entry_id as id
    from locker_private.diary_publications p
    where p.locker_id=p_locker_id
  ) entries;
  return v_result;
end;
$$;

create or replace function public.locker_diary_publish_entry(
  p_locker_id uuid,p_entry_id uuid,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_row locker_private.diary_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  select * into v_row from locker_private.diary_drafts
    where locker_id=p_locker_id and id=p_entry_id for update;
  if not found or p_expected_version is distinct from v_row.version then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  insert into locker_private.diary_publications(
    locker_id,entry_id,entry_date,date_is_migration_date,revision,title,body
  ) values(
    p_locker_id,v_row.id,v_row.entry_date,v_row.date_is_migration_date,
    v_row.revision,v_row.title,v_row.body
  )
  on conflict(locker_id,entry_id) do update
    set entry_date=excluded.entry_date,
        date_is_migration_date=excluded.date_is_migration_date,
        revision=excluded.revision,title=excluded.title,body=excluded.body;
  update locker_private.diary_drafts set version=version+1
    where locker_id=p_locker_id and id=v_row.id returning * into v_row;
  return locker_private.diary_entry_json(p_locker_id,v_row.id);
exception when unique_violation then
  raise exception using errcode='22023',message='diary publication date already exists';
end;
$$;

alter function public.locker_diary_list_shared(uuid) volatile;

commit;
