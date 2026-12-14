-- =============================================================================
-- H-021: Auto-send reports to all approvers
--
-- Run after the H-020 migration.
-- Reporters no longer choose an approver. Every report, NTE and NOD goes to all
-- active approvers except the reporter, the reported employee, the people
-- listed in the report and anyone added to the case chat. Any of them may
-- decide and the first decision counts: cases.approver_id now records the
-- approver who decided the report and stays empty until then. Notices keep
-- their own decider in case_documents.approval.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Data: reports still waiting lose their chosen approver, so any eligible
-- approver can decide them. Decided reports keep the approver who decided.
-- ---------------------------------------------------------------------------
alter table public.cases alter column approver_id drop not null;
comment on column public.cases.approver_id is
  'The approver who decided the report (H-021); null while any eligible approver may decide.';

update public.cases set approver_id = null where status = 'pending_approval';

-- ---------------------------------------------------------------------------
-- Who may decide on a case.
-- ---------------------------------------------------------------------------
create function public.is_eligible_approver(p_case_id uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.cases c
    join public.profiles p on p.id = p_user
    where c.id = p_case_id
      and p.active and p.role <> 'admin' and p.approver_tagged
      and p_user <> c.reporter_id and p_user <> c.accused_id
      and not (p_user = any (c.involved_ids))
      and not exists (
        select 1 from public.case_participants cp
        where cp.case_id = c.id and cp.user_id = p_user
      )
  )
$$;

-- Active approvers who may decide this case; empty means HR must be alerted.
create function public.eligible_approver_ids(p_case_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
  where public.is_eligible_approver(p_case_id, p.id)
$$;

-- ---------------------------------------------------------------------------
-- Access: eligible approvers see the case; the approver who decided keeps
-- seeing it even after the privilege is turned off.
-- ---------------------------------------------------------------------------
create or replace function public.can_view_case(p_case_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and public.is_active_user() and (
      c.reporter_id = auth.uid()
      or (
        auth.uid() <> c.accused_id and not (auth.uid() = any (c.involved_ids)) and (
          public.is_hr()
          or c.approver_id = auth.uid()
          or public.is_eligible_approver(c.id, auth.uid())
        )
      )
      or exists (
        select 1 from public.case_participants cp
        where cp.case_id = c.id and cp.user_id = auth.uid()
      )
    )
  )
$$;

create or replace function public.is_case_staff(p_case_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and public.is_active_user()
      and auth.uid() <> c.reporter_id and auth.uid() <> c.accused_id
      and not (auth.uid() = any (c.involved_ids))
      and (
        public.is_hr()
        or c.approver_id = auth.uid()
        or public.is_eligible_approver(c.id, auth.uid())
      )
  )
$$;

-- Reports and notices this person could decide on now, for the warning
-- before HR removes the privilege.
create or replace function public.count_pending_approvals(p_user uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_hr() then
    raise exception 'Only HR can change the Approver privilege.';
  end if;
  return (select count(*) from public.cases c
          where c.status in ('pending_approval', 'nte_review', 'nod_review')
            and public.is_eligible_approver(c.id, p_user));
end
$$;

-- Internal helpers: used by the access functions above, never called directly.
revoke execute on function public.is_eligible_approver(uuid, uuid),
  public.eligible_approver_ids(uuid) from public, anon, authenticated;
