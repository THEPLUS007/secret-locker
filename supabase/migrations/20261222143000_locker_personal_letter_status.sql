begin;

-- The owner sees publication status for the original receiving period,
-- independently of the draft's current recipient and saved period.
create function locker_private.personal_letter_publication_revoked(p_locker_id uuid,p_letter_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from locker_private.personal_letter_publications p
    where p.locker_id=p_locker_id and p.id=p_letter_id and not exists (
      select 1 from locker_private.memberships m
      where (m.locker_id,m.user_id,m.membership_instance_id) =
        (p.locker_id,p.recipient_id,p.membership_instance_id)
    )
  );
$$;

-- Use the existing owner checks and retain the legacy response shapes.
create function public.locker_personal_letter_draft_list_status(p_locker_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(item || jsonb_build_object('publicationRevoked',
    locker_private.personal_letter_publication_revoked(p_locker_id,(item->>'id')::uuid)) order by pos),'[]'::jsonb)
  from jsonb_array_elements(public.locker_personal_letter_draft_list(p_locker_id))
    with ordinality as rows(item,pos);
$$;

create function public.locker_personal_letter_draft_read_status(p_locker_id uuid,p_letter_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.locker_personal_letter_draft_read(p_locker_id,p_letter_id)
    || jsonb_build_object('publicationRevoked',
      locker_private.personal_letter_publication_revoked(p_locker_id,p_letter_id));
$$;

-- Only a deliberate owner action deletes a draft. The existing foreign key
-- cascades to that letter's publication, including one from a prior period.
create function public.locker_personal_letter_delete(
  p_locker_id uuid,p_letter_id uuid,p_expected_revision bigint
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_revision bigint;
begin
  perform locker_private.lock_owner(p_locker_id,locker_private.caller_id());
  select revision into v_revision from locker_private.personal_letter_drafts
    where locker_id=p_locker_id and id=p_letter_id;
  if not found then
    raise exception using errcode='42501',message='personal letter unavailable';
  end if;
  if v_revision is distinct from p_expected_revision then
    raise exception using errcode='40001',message='personal letter revision changed';
  end if;
  delete from locker_private.personal_letter_drafts where locker_id=p_locker_id and id=p_letter_id;
  return jsonb_build_object('deleted',true);
end;
$$;

revoke all on function locker_private.personal_letter_publication_revoked(uuid,uuid),
  public.locker_personal_letter_draft_list_status(uuid),
  public.locker_personal_letter_draft_read_status(uuid,uuid),
  public.locker_personal_letter_delete(uuid,uuid,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.locker_personal_letter_draft_list_status(uuid),
  public.locker_personal_letter_draft_read_status(uuid,uuid),
  public.locker_personal_letter_delete(uuid,uuid,bigint) to authenticated;

commit;
