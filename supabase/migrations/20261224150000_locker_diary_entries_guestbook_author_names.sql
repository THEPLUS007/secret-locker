begin;

alter table locker_private.diary_drafts
  add column entry_date date not null default current_date,
  add column is_legacy boolean not null default true,
  add column date_is_migration_date boolean not null default true;
alter table locker_private.diary_drafts
  alter column date_is_migration_date set default false;

alter table locker_private.diary_publications
  drop constraint diary_publications_locker_id_fkey;
alter table locker_private.diary_drafts drop constraint diary_drafts_pkey;
alter table locker_private.diary_drafts add primary key (locker_id,id);
create unique index diary_drafts_entry_date_key
  on locker_private.diary_drafts (locker_id,entry_date);
create unique index diary_drafts_legacy_key
  on locker_private.diary_drafts (locker_id) where is_legacy;
create index diary_drafts_owner_page_idx
  on locker_private.diary_drafts (locker_id,entry_date desc,id desc);

alter table locker_private.diary_publications add column entry_id uuid;
update locker_private.diary_publications p
set entry_id=d.id
from locker_private.diary_drafts d
where d.locker_id=p.locker_id;
alter table locker_private.diary_publications
  alter column entry_id set not null,
  drop constraint diary_publications_pkey,
  add primary key (locker_id,entry_id),
  add constraint diary_publications_entry_fkey
    foreign key (locker_id,entry_id)
    references locker_private.diary_drafts(locker_id,id) on delete cascade;
create index diary_publications_page_idx
  on locker_private.diary_publications (locker_id,entry_id);

create function locker_private.diary_entry_json(p_locker_id uuid,p_entry_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',d.id,'date',d.entry_date,
    'dateIsMigrationDate',d.date_is_migration_date,'title',d.title,'body',d.body,
    'revision',d.revision,'version',d.version,'publishedRevision',p.revision)
  from locker_private.diary_drafts d
  left join locker_private.diary_publications p
    on p.locker_id=d.locker_id and p.entry_id=d.id
  where d.locker_id=p_locker_id and d.id=p_entry_id
$$;
create function locker_private.diary_legacy_json(p_locker_id uuid,p_entry_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',d.id,'title',d.title,'body',d.body,
    'revision',d.revision,'version',d.version,'publishedRevision',p.revision)
  from locker_private.diary_drafts d
  left join locker_private.diary_publications p
    on p.locker_id=d.locker_id and p.entry_id=d.id
  where d.locker_id=p_locker_id and d.id=p_entry_id
$$;
revoke all on function locker_private.diary_entry_json(uuid,uuid)
  from public,anon,authenticated,service_role;
revoke all on function locker_private.diary_legacy_json(uuid,uuid)
  from public,anon,authenticated,service_role;

-- Keep the original one-diary RPCs as a compatibility surface for the
-- migrated entry only. New clients use the entry-scoped RPCs below.
create or replace function public.locker_diary_read_draft(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner uuid; v_entry uuid;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  select owner_id into v_owner from locker_private.lockers where id=p_locker_id;
  if not found or v_owner<>v_uid then
    raise exception using errcode='42501',message='diary unavailable';
  end if;
  select id into v_entry from locker_private.diary_drafts
    where locker_id=p_locker_id and is_legacy;
  if not found then return null; end if;
  return locker_private.diary_legacy_json(p_locker_id,v_entry);
end;
$$;

create or replace function public.locker_diary_save_draft(
  p_locker_id uuid,p_title text,p_body text,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_row locker_private.diary_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  if p_title is null or char_length(p_title)>120 or p_title !~ '[^[:space:]]'
    or p_body is null or char_length(p_body)>2000 or p_body !~ '[^[:space:]]' then
    raise exception using errcode='22023',message='invalid diary title or body';
  end if;
  select * into v_row from locker_private.diary_drafts
    where locker_id=p_locker_id and is_legacy for update;
  if p_expected_version is distinct from coalesce(v_row.version,0) then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  if not found then
    insert into locker_private.diary_drafts(locker_id,revision,version,title,body,is_legacy)
      values(p_locker_id,1,1,p_title,p_body,true) returning * into v_row;
  else
    update locker_private.diary_drafts
      set revision=revision+1,version=version+1,title=p_title,body=p_body
      where locker_id=p_locker_id and id=v_row.id returning * into v_row;
  end if;
  return locker_private.diary_legacy_json(p_locker_id,v_row.id);
exception when unique_violation then
  raise exception using errcode='22023',message='diary date already has an entry';
end;
$$;

create or replace function public.locker_diary_publish(p_locker_id uuid,p_expected_version bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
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
  insert into locker_private.diary_publications(locker_id,entry_id,revision,title,body)
    values(p_locker_id,v_row.id,v_row.revision,v_row.title,v_row.body)
  on conflict(locker_id,entry_id) do update
    set revision=excluded.revision,title=excluded.title,body=excluded.body;
  update locker_private.diary_drafts set version=version+1
    where locker_id=p_locker_id and id=v_row.id;
  return locker_private.diary_legacy_json(p_locker_id,v_row.id);
end;
$$;

create or replace function public.locker_diary_unpublish(p_locker_id uuid,p_expected_version bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_row locker_private.diary_drafts%rowtype;
  v_state text;
  v_control text;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  v_state:=locker_private.lifecycle_state(p_locker_id);
  select * into v_row from locker_private.diary_drafts
    where locker_id=p_locker_id and is_legacy for update;
  if not found or p_expected_version is distinct from v_row.version then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  if v_state in ('active','read_only','expired') then
    v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
    perform set_config('locker.lifecycle_control','allow',true);
  end if;
  delete from locker_private.diary_publications
    where locker_id=p_locker_id and entry_id=v_row.id;
  if found then
    update locker_private.diary_drafts set version=version+1
      where locker_id=p_locker_id and id=v_row.id returning * into v_row;
  end if;
  if v_control is not null then
    perform set_config('locker.lifecycle_control',v_control,true);
  end if;
  if v_state='expired' then return jsonb_build_object('unpublished',true); end if;
  return locker_private.diary_legacy_json(p_locker_id,v_row.id);
end;
$$;

create or replace function public.locker_diary_read(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_result jsonb;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  if not exists(select 1 from locker_private.memberships
    where locker_id=p_locker_id and user_id=v_uid) then
    raise exception using errcode='42501',message='diary unavailable';
  end if;
  select jsonb_build_object('title',p.title,'body',p.body,'revision',p.revision)
    into v_result
  from locker_private.diary_drafts d
  join locker_private.memberships m
    on m.locker_id=d.locker_id and m.user_id=v_uid
  join locker_private.diary_publications p
    on p.locker_id=d.locker_id and p.entry_id=d.id
  where d.locker_id=p_locker_id and d.is_legacy;
  return v_result;
end;
$$;

create function public.locker_diary_list_drafts(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner uuid; v_result jsonb;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  select owner_id into v_owner from locker_private.lockers where id=p_locker_id;
  if not found or v_owner<>v_uid then
    raise exception using errcode='42501',message='diary unavailable';
  end if;
  select coalesce(jsonb_agg(row_data order by entry_date desc,id desc),'[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object('id',d.id,'date',d.entry_date,
      'dateIsMigrationDate',d.date_is_migration_date,'title',d.title,'body',d.body,
      'revision',d.revision,'version',d.version,'publishedRevision',p.revision) as row_data,
      d.entry_date,d.id
    from locker_private.diary_drafts d
    left join locker_private.diary_publications p
      on p.locker_id=d.locker_id and p.entry_id=d.id
    where d.locker_id=p_locker_id
  ) entries;
  return v_result;
end;
$$;

create function public.locker_diary_list_shared(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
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
    select jsonb_build_object('id',d.id,'date',d.entry_date,
      'dateIsMigrationDate',d.date_is_migration_date,'title',p.title,'body',p.body,
      'revision',p.revision) as row_data,d.entry_date,d.id
    from locker_private.diary_drafts d
    join locker_private.diary_publications p
      on p.locker_id=d.locker_id and p.entry_id=d.id
    where d.locker_id=p_locker_id
  ) entries;
  return v_result;
end;
$$;

create function public.locker_diary_save_entry(
  p_locker_id uuid,p_entry_id uuid,p_date date,p_title text,p_body text,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_row locker_private.diary_drafts%rowtype;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  if p_date is null or p_title is null or char_length(p_title)>120 or p_title !~ '[^[:space:]]'
    or p_body is null or char_length(p_body)>2000 or p_body !~ '[^[:space:]]' then
    raise exception using errcode='22023',message='invalid diary date, title or body';
  end if;
  if p_entry_id is null then
    if p_expected_version is distinct from 0 then
      raise exception using errcode='40001',message='diary version changed';
    end if;
    insert into locker_private.diary_drafts(locker_id,entry_date,revision,version,title,body,is_legacy)
      values(p_locker_id,p_date,1,1,p_title,p_body,false) returning * into v_row;
  else
    select * into v_row from locker_private.diary_drafts
      where locker_id=p_locker_id and id=p_entry_id for update;
    if not found then
      raise exception using errcode='42501',message='diary unavailable';
    end if;
    if p_expected_version is distinct from v_row.version then
      raise exception using errcode='40001',message='diary version changed';
    end if;
    update locker_private.diary_drafts
      set date_is_migration_date=case
          when entry_date is distinct from p_date then false else date_is_migration_date end,
        entry_date=p_date,revision=revision+1,version=version+1,title=p_title,body=p_body
      where locker_id=p_locker_id and id=p_entry_id returning * into v_row;
  end if;
  return locker_private.diary_entry_json(p_locker_id,v_row.id);
exception when unique_violation then
  raise exception using errcode='22023',message='diary date already has an entry';
end;
$$;

create function public.locker_diary_publish_entry(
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
  insert into locker_private.diary_publications(locker_id,entry_id,revision,title,body)
    values(p_locker_id,v_row.id,v_row.revision,v_row.title,v_row.body)
  on conflict(locker_id,entry_id) do update
    set revision=excluded.revision,title=excluded.title,body=excluded.body;
  update locker_private.diary_drafts set version=version+1
    where locker_id=p_locker_id and id=v_row.id returning * into v_row;
  return locker_private.diary_entry_json(p_locker_id,v_row.id);
end;
$$;

create function public.locker_diary_unpublish_entry(
  p_locker_id uuid,p_entry_id uuid,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_row locker_private.diary_drafts%rowtype;
  v_state text;
  v_control text;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  v_state:=locker_private.lifecycle_state(p_locker_id);
  select * into v_row from locker_private.diary_drafts
    where locker_id=p_locker_id and id=p_entry_id for update;
  if not found or p_expected_version is distinct from v_row.version then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  if v_state in ('active','read_only','expired') then
    v_control:=coalesce(current_setting('locker.lifecycle_control',true),'');
    perform set_config('locker.lifecycle_control','allow',true);
  end if;
  delete from locker_private.diary_publications
    where locker_id=p_locker_id and entry_id=p_entry_id;
  if found then
    update locker_private.diary_drafts set version=version+1
      where locker_id=p_locker_id and id=p_entry_id returning * into v_row;
  end if;
  if v_control is not null then
    perform set_config('locker.lifecycle_control',v_control,true);
  end if;
  if v_state='expired' then return jsonb_build_object('unpublished',true); end if;
  return locker_private.diary_entry_json(p_locker_id,p_entry_id);
end;
$$;

create function public.locker_diary_delete_entry(
  p_locker_id uuid,p_entry_id uuid,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_version bigint;
begin
  perform locker_private.lock_owner(p_locker_id,v_uid);
  select version into v_version from locker_private.diary_drafts
    where locker_id=p_locker_id and id=p_entry_id for update;
  if not found then
    raise exception using errcode='42501',message='diary unavailable';
  end if;
  if p_expected_version is distinct from v_version then
    raise exception using errcode='40001',message='diary version changed';
  end if;
  delete from locker_private.diary_drafts
    where locker_id=p_locker_id and id=p_entry_id;
  return jsonb_build_object('deleted',true);
end;
$$;

create function locker_private.guestbook_author_name(p_locker_id uuid,p_instance_id uuid)
returns text language sql stable security definer set search_path='' as $$
  select case
    when p_instance_id is null then '기존 작성자'
    when m.membership_instance_id is null then '이전 그룹원'
    when m.display_name is null
      or m.display_name ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      or m.display_name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then '그룹원'
    else m.display_name
  end
  from (select 1) seed
  left join locker_private.memberships m
    on m.locker_id=p_locker_id and m.membership_instance_id=p_instance_id
$$;
revoke all on function locker_private.guestbook_author_name(uuid,uuid)
  from public,anon,authenticated,service_role;

create or replace function public.locker_guestbook_list(
  p_locker_id uuid,p_before_created_at timestamptz default null,p_before_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner boolean; v_result jsonb;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  select l.owner_id=v_uid into v_owner from locker_private.lockers l
    where l.id=p_locker_id and (l.owner_id=v_uid or exists(
      select 1 from locker_private.memberships m where m.locker_id=l.id and m.user_id=v_uid));
  if not found then
    raise exception using errcode='42501',message='guestbook unavailable';
  end if;
  if (p_before_created_at is null)<>(p_before_id is null) then
    raise exception using errcode='22023',message='invalid guestbook cursor';
  end if;
  select coalesce(jsonb_agg(row_data order by created_at desc,id desc),'[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object('id',e.id,'body',e.body,'visibility',e.visibility,
      'createdAt',e.created_at,
      'authorName',locker_private.guestbook_author_name(e.locker_id,e.author_membership_id)) as row_data,
      e.created_at,e.id
    from locker_private.guestbook_entries e
    where e.locker_id=p_locker_id and (v_owner or e.visibility='group')
      and (p_before_id is null or (e.created_at,e.id)<(p_before_created_at,p_before_id))
    order by e.created_at desc,e.id desc limit 30
  ) entries;
  return v_result;
end;
$$;

create or replace function public.locker_guestbook_list_v2(
  p_locker_id uuid,p_before_created_at timestamptz default null,p_before_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid:=locker_private.caller_id();
  v_owner boolean;
  v_membership uuid;
  v_result jsonb;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  select l.owner_id=v_uid,m.membership_instance_id into v_owner,v_membership
  from locker_private.lockers l left join locker_private.memberships m
    on m.locker_id=l.id and m.user_id=v_uid
  where l.id=p_locker_id and (l.owner_id=v_uid or m.user_id is not null);
  if not found then
    raise exception using errcode='42501',message='guestbook unavailable';
  end if;
  if (p_before_created_at is null)<>(p_before_id is null) then
    raise exception using errcode='22023',message='invalid guestbook cursor';
  end if;
  select coalesce(jsonb_agg(row_data order by created_at desc,id desc),'[]'::jsonb)
    into v_result
  from (
    select jsonb_build_object('id',e.id,'body',e.body,'visibility',e.visibility,
      'createdAt',e.created_at,
      'canDelete',v_owner or coalesce(e.author_membership_id=v_membership,false),
      'authorName',locker_private.guestbook_author_name(e.locker_id,e.author_membership_id)) as row_data,
      e.created_at,e.id
    from locker_private.guestbook_entries e
    where e.locker_id=p_locker_id
      and (v_owner or e.visibility='group' or e.author_membership_id=v_membership)
      and (p_before_id is null or (e.created_at,e.id)<(p_before_created_at,p_before_id))
    order by e.created_at desc,e.id desc limit 30
  ) entries;
  return v_result;
end;
$$;

create or replace function public.locker_guestbook_read(p_locker_id uuid,p_entry_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_result jsonb;
begin
  perform locker_private.require_lifecycle_read_access(p_locker_id);
  select jsonb_build_object('id',e.id,'body',e.body,'visibility',e.visibility,
    'createdAt',e.created_at,
    'authorName',locker_private.guestbook_author_name(e.locker_id,e.author_membership_id))
    into v_result
  from locker_private.guestbook_entries e
  join locker_private.lockers l on l.id=e.locker_id
  where l.id=p_locker_id and e.id=p_entry_id and (l.owner_id=v_uid or exists(
    select 1 from locker_private.memberships m where m.locker_id=l.id and m.user_id=v_uid
      and (e.visibility='group' or e.author_membership_id=m.membership_instance_id)));
  if not found then
    raise exception using errcode='42501',message='guestbook unavailable';
  end if;
  return v_result;
end;
$$;

revoke all on function
  public.locker_diary_read_draft(uuid),
  public.locker_diary_save_draft(uuid,text,text,bigint),
  public.locker_diary_publish(uuid,bigint),
  public.locker_diary_unpublish(uuid,bigint),
  public.locker_diary_read(uuid),
  public.locker_diary_list_drafts(uuid),
  public.locker_diary_list_shared(uuid),
  public.locker_diary_save_entry(uuid,uuid,date,text,text,bigint),
  public.locker_diary_publish_entry(uuid,uuid,bigint),
  public.locker_diary_unpublish_entry(uuid,uuid,bigint),
  public.locker_diary_delete_entry(uuid,uuid,bigint),
  public.locker_guestbook_list(uuid,timestamptz,uuid),
  public.locker_guestbook_list_v2(uuid,timestamptz,uuid),
  public.locker_guestbook_read(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function
  public.locker_diary_read_draft(uuid),
  public.locker_diary_save_draft(uuid,text,text,bigint),
  public.locker_diary_publish(uuid,bigint),
  public.locker_diary_unpublish(uuid,bigint),
  public.locker_diary_read(uuid),
  public.locker_diary_list_drafts(uuid),
  public.locker_diary_list_shared(uuid),
  public.locker_diary_save_entry(uuid,uuid,date,text,text,bigint),
  public.locker_diary_publish_entry(uuid,uuid,bigint),
  public.locker_diary_unpublish_entry(uuid,uuid,bigint),
  public.locker_diary_delete_entry(uuid,uuid,bigint),
  public.locker_guestbook_list(uuid,timestamptz,uuid),
  public.locker_guestbook_list_v2(uuid,timestamptz,uuid),
  public.locker_guestbook_read(uuid,uuid)
  to authenticated;

alter function public.locker_diary_read_draft(uuid) volatile;
alter function public.locker_diary_read(uuid) volatile;
alter function public.locker_diary_list_drafts(uuid) volatile;
alter function public.locker_diary_list_shared(uuid) volatile;
alter function public.locker_guestbook_list(uuid,timestamptz,uuid) volatile;
alter function public.locker_guestbook_list_v2(uuid,timestamptz,uuid) volatile;
alter function public.locker_guestbook_read(uuid,uuid) volatile;

commit;
