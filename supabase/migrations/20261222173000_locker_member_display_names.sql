begin;

-- An optional label for this approved membership period. Existing memberships
-- stay unnamed. Removing the membership also removes the label.
alter table locker_private.memberships add column display_name text;
alter table locker_private.memberships add constraint locker_member_display_name_valid check (
  display_name is null or (
    char_length(display_name) between 1 and 24
    and display_name = btrim(display_name)
    and display_name !~ '[[:cntrl:]<>]'
    and display_name !~ U&'[\0080-\009F\00AD\061C\180E\200B-\200F\2028-\202E\2060-\206F\FEFF]'
    and display_name !~ (U&'^[' || U&'\0009-\000D\0020\00A0\1680\2000-\200A\202F\205F\3000' || ']|['
      || U&'\0009-\000D\0020\00A0\1680\2000-\200A\202F\205F\3000' || ']$')
  )
);

create function public.locker_member_names(p_locker_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner uuid;
begin
  select owner_id into v_owner from locker_private.lockers where id=p_locker_id;
  if v_owner is distinct from v_uid and not exists (
    select 1 from locker_private.memberships where locker_id=p_locker_id and user_id=v_uid
  ) then raise exception using errcode='42501',message='membership unavailable'; end if;

  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.user_id,'instanceId',m.membership_instance_id,'name',m.display_name
  ) order by m.user_id),'[]'::jsonb)
  from locker_private.memberships m
  where m.locker_id=p_locker_id and (v_owner=v_uid or m.user_id=v_uid));
end;
$$;

create function public.locker_member_name_save(
  p_locker_id uuid, p_member_id uuid, p_instance_id uuid, p_name text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=locker_private.caller_id(); v_owner uuid; v_row locker_private.memberships%rowtype;
begin
  select owner_id into v_owner from locker_private.lockers where id=p_locker_id for update;
  if not found or (v_owner<>v_uid and p_member_id is distinct from v_uid) then
    raise exception using errcode='42501',message='membership unavailable';
  end if;
  update locker_private.memberships set display_name=p_name
  where locker_id=p_locker_id and user_id=p_member_id and membership_instance_id=p_instance_id
  returning * into v_row;
  if not found then raise exception using errcode='42501',message='membership unavailable'; end if;
  return jsonb_build_object('id',v_row.user_id,'instanceId',v_row.membership_instance_id,'name',v_row.display_name);
exception when check_violation then
  raise exception using errcode='22023',message='invalid display name';
end;
$$;

revoke all on function public.locker_member_names(uuid),
  public.locker_member_name_save(uuid,uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.locker_member_names(uuid),
  public.locker_member_name_save(uuid,uuid,uuid,text) to authenticated;

commit;
