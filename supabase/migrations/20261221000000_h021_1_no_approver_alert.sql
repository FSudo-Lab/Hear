-- H-021.1: make sure HR sees it when a report or notice has no eligible approver.
--   1. The "No approver available" notification ignores the Approvals preference.
--   2. get_dashboard() gives HR the cases that are waiting with nobody to decide them.
-- Run after 20261219000000_h019_2_everything_else.sql. Safe to run more than once.

create or replace function public.request_approval(p_case uuid, p_title text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.cases;
  a uuid;
  found boolean := false;
begin
  select * into c from public.cases where id = p_case;
  for a in select public.eligible_approver_ids(p_case) loop
    perform public.notify(a, p_case, p_title, p_body, 'approvals');
    found := true;
  end loop;
  if found then return; end if;
  perform public.add_case_log(p_case, 'No approver is available for this case', null, 'staff');
  for a in select p.id from public.profiles p
           where p.role = 'hr' and p.active and not public.is_involved(c, p.id) loop
    perform public.notify(a, p_case, 'No approver available',
      c.code || ' has no available approver. Give someone the Approver privilege to review it.',
      null); -- no preference: HR must act, so this is always sent
  end loop;
end
$$;

create or replace function public.get_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  p public.profiles;
  c public.cases;
  rel text;
  in_scope boolean;
  n_open integer := 0;
  n_waiting integer := 0;
  n_closed integer := 0;
  n_action integer := 0;
  n_reports integer := 0;
  n_notices integer := 0;
  n_mine integer := 0;
  n_overdue integer := 0;
  n_to_approve integer := 0;
  n_docs_to_approve integer := 0;
  approver_items jsonb := '[]'::jsonb;
  no_approver jsonb := '[]'::jsonb;
  base jsonb;
begin
  select * into p from public.profiles where id = me and active;
  if p.id is null then raise exception 'Your session ended. Sign in again to continue.'; end if;
  if p.role = 'admin' then
    return jsonb_build_object(
      'open', (select count(*) from public.cases where public.is_open_status(status)),
      'awaitingExplanation', (select count(*) from public.cases where status = 'nte_issued'),
      'closed', (select count(*) from public.cases where status in ('closed', 'rejected')),
      'needsAction', (select count(*) from public.cases
                      where assigned_hr_id is null and public.is_open_status(status)),
      'extra', jsonb_build_array(
        jsonb_build_object('label', 'Active users',
          'value', (select count(*) from public.profiles where active)),
        jsonb_build_object('label', 'HR accounts',
          'value', (select count(*) from public.profiles where role = 'hr' and active)),
        jsonb_build_object('label', 'Pending invitations',
          'value', (select count(*) from public.invitations where accepted_at is null))));
  end if;

  for c in select * from public.cases loop
    rel := public.case_relation(c, me);
    continue when rel is null;
    -- Employees count every case they are part of; staff count the ones they handle.
    in_scope := p.role = 'employee' or rel in ('hr', 'approver');
    if in_scope and public.is_open_status(c.status) then n_open := n_open + 1; end if;
    if in_scope and c.status = 'nte_issued' then n_waiting := n_waiting + 1; end if;
    if in_scope and c.status in ('closed', 'rejected') then n_closed := n_closed + 1; end if;
    if public.case_needs_action(c, me, public.case_perms(c, me, rel)) then
      n_action := n_action + 1;
    end if;
    if rel = 'hr' and public.awaiting_approver(c.status)
       and not exists (select 1 from public.eligible_approver_ids(c.id)) then
      no_approver := no_approver || jsonb_build_object('id', c.id, 'code', c.code);
    end if;
    if rel = 'reporter' then n_reports := n_reports + 1; end if;
    if rel = 'accused' then n_notices := n_notices + 1; end if;
    if c.assigned_hr_id = me and public.is_open_status(c.status) then n_mine := n_mine + 1; end if;
    if c.status = 'nte_issued' and c.nte_due_at is not null and now() > c.nte_due_at then
      n_overdue := n_overdue + 1;
    end if;
    if public.is_eligible_approver(c.id, me) then
      if c.status = 'pending_approval' then n_to_approve := n_to_approve + 1; end if;
      if c.status in ('nte_review', 'nod_review') then
        n_docs_to_approve := n_docs_to_approve + 1;
      end if;
    end if;
  end loop;

  base := jsonb_build_object('open', n_open, 'awaitingExplanation', n_waiting,
                             'closed', n_closed, 'needsAction', n_action);
  if p.approver_tagged then
    approver_items := jsonb_build_array(
      jsonb_build_object('label', 'Reports to approve', 'value', n_to_approve),
      jsonb_build_object('label', 'NTE / NOD to approve', 'value', n_docs_to_approve));
  end if;
  if p.role = 'employee' then
    return base || jsonb_build_object('extra', jsonb_build_array(
      jsonb_build_object('label', 'My reports', 'value', n_reports),
      jsonb_build_object('label', 'Notices to me', 'value', n_notices)) || approver_items);
  end if;
  return base || jsonb_build_object('extra', jsonb_build_array(
    jsonb_build_object('label', 'Assigned to me', 'value', n_mine),
    jsonb_build_object('label', 'Overdue explanations', 'value', n_overdue)) || approver_items,
    'noApprover', no_approver);
end
$$;
