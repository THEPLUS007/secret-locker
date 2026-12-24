-- Apply to a disposable DB after all migrations. Inspect effective grants,
-- including privileges inherited from PUBLIC.
do $$
declare
  relation record;
  routine record;
  role_name text;
  tables_checked integer := 0;
  definers_checked integer := 0;
begin
  for relation in
    select c.oid,c.relname,c.relrowsecurity
      from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='locker_private' and c.relkind in ('r','p')
  loop
    tables_checked := tables_checked+1;
    if not relation.relrowsecurity then
      raise exception 'RLS disabled on %',relation.relname;
    end if;
    foreach role_name in array array['anon','authenticated','service_role'] loop
      if pg_catalog.has_table_privilege(role_name,relation.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
        raise exception 'Direct table privilege for % on %',role_name,relation.relname;
      end if;
      if pg_catalog.has_any_column_privilege(role_name,relation.oid,'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception 'Direct column privilege for % on %',role_name,relation.relname;
      end if;
    end loop;
  end loop;

  for routine in
    select p.oid,p.proname,p.proconfig,n.nspname
      from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where p.prosecdef and (n.nspname='locker_private' or
        (n.nspname='public' and left(p.proname,7)='locker_'))
  loop
    definers_checked := definers_checked+1;
    if not coalesce('search_path=""'=any(routine.proconfig),false) then
      raise exception 'Unpinned search_path on %',routine.proname;
    end if;
    if pg_catalog.has_function_privilege('anon',routine.oid,'EXECUTE') then
      raise exception 'Anonymous execute on %',routine.proname;
    end if;
    if routine.proname in ('locker_album_store_verified','locker_album_store_named','locker_door_photo_store') then
      if pg_catalog.has_function_privilege('authenticated',routine.oid,'EXECUTE')
         or not pg_catalog.has_function_privilege('service_role',routine.oid,'EXECUTE') then
        raise exception 'Unexpected storage grant on %',routine.proname;
      end if;
    end if;
  end loop;

  if tables_checked=0 or definers_checked=0 then
    raise exception 'No locker schema or routines';
  end if;
  raise notice 'RLS/direct grants checked on % tables; search_path/execute checked on % definers',tables_checked,definers_checked;
end $$;
