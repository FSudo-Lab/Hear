-- H-028.2 Separation: every rule, function, link and file is limited to one company.
--
-- Three layers, so one mistake is not enough to leak a report:
--   1. Policies: a restrictive "own company" policy on every company table, on top of the
--      existing role rules.
--   2. Functions: security definer functions skip policies, so each one filters by company.
--   3. Links: foreign keys include the company, so a row cannot point into another company.
--
-- Users notice nothing: there is still one company, and the database refuses a second one
-- until H-028.4.
--
-- Runs as one transaction: if any step fails, nothing changes. Works with the app version
-- before it. Runs after 20261224010000_h028_1_with_maintenance.sql.
-- Before running it on the shared project, export the data (the Free plan has no automatic backups).

begin;

-- ---------------------------------------------------------------------------
-- Keys and names are counted per company
-- ---------------------------------------------------------------------------
alter table public.categories drop constraint categories_name_key, add unique (company_id, name);
alter table public.sources drop constraint sources_name_key, add unique (company_id, name);
alter table public.positions drop constraint positions_name_key, add unique (company_id, name);
-- locations and departments never had a unique name: save_ref_item() refuses duplicates.
alter table public.profiles drop constraint profiles_user_code_key, add unique (company_id, user_code);
alter table public.profiles
  drop constraint profiles_approver_number_key, add unique (company_id, approver_number);
drop index public.invitations_one_pending_per_email;
create unique index invitations_one_pending_per_email on public.invitations (company_id, email)
  where accepted_at is null;

-- One settings row and one Code of Conduct draft per company; versions count per company.
alter table public.company_settings
  drop constraint company_settings_pkey, add primary key (company_id);
alter table public.coc_draft drop constraint coc_draft_based_on_version_fkey;
alter table public.coc_draft drop constraint coc_draft_pkey, add primary key (company_id);
alter table public.coc_versions
  drop constraint coc_versions_pkey, add primary key (company_id, version);
alter table public.terms_versions
  drop constraint terms_versions_pkey, add primary key (company_id, version);
alter table public.coc_draft add constraint coc_draft_based_on_version_fkey
  foreign key (company_id, based_on_version) references public.coc_versions (company_id, version);

-- ---------------------------------------------------------------------------
-- Links between rows include the company
-- ---------------------------------------------------------------------------
alter table public.locations add unique (company_id, id);
alter table public.departments add unique (company_id, id);
alter table public.categories add unique (company_id, id);
alter table public.sources add unique (company_id, id);
alter table public.profiles add unique (company_id, id);
alter table public.cases add unique (company_id, id);

-- Each single-column link between company tables becomes (company_id, column), with the same
-- name and delete rule. "Set null" clears only the link, never the company.
do $$
declare
  k record;
begin
  for k in
    select c.conname, c.conrelid::regclass as child, c.confrelid::regclass as parent,
           a.attname as col,
           case c.confdeltype when 'c' then ' on delete cascade' when 'r' then ' on delete restrict'
             when 'n' then format(' on delete set null (%I)', a.attname) else '' end as rule
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace
      and cardinality(c.conkey) = 1
      and c.confrelid in ('public.locations'::regclass, 'public.departments'::regclass,
                          'public.categories'::regclass, 'public.sources'::regclass,
                          'public.profiles'::regclass, 'public.cases'::regclass)
  loop
    execute format('alter table %s drop constraint %I', k.child, k.conname);
    execute format(
      'alter table %s add constraint %I foreign key (company_id, %I) references %s (company_id, id)%s',
      k.child, k.conname, k.col, k.parent, k.rule);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Policies: only rows of the signed-in person's company
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  for t in
    select c.relname from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'company_id'
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'profiles'
  loop
    execute format(
      'create policy "own company" on public.%I as restrictive for all to authenticated
         using (company_id = (select public.my_company_id()))
         with check (company_id = (select public.my_company_id()))', t);
  end loop;
end
$$;
-- People may still read their own row when deactivated or suspended: the app signs them out.
create policy "own company" on public.profiles as restrictive for all to authenticated
  using (company_id = (select public.my_company_id()) or id = (select auth.uid()))
  with check (company_id = (select public.my_company_id()) or id = (select auth.uid()));

-- These two gain a company argument, so the old versions go.
drop function public.next_user_code(public.hear_role);
drop function public.next_approver_number();

-- ---------------------------------------------------------------------------
-- Shared checks: most case functions go through these
-- ---------------------------------------------------------------------------

create or replace function public.default_company_id()
returns uuid
language sql
stable security definer
set search_path = ''
as $function$
  select case when auth.uid() is not null then public.my_company_id()
    else (select c.id from public.companies c where (select count(*) from public.companies) = 1) end
$function$;

create or replace function public.case_relation(c public.cases, p_user uuid)
returns text
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  p public.profiles;
begin
  select * into p from public.profiles where id = p_user;
  if p.id is null or not p.active or p.company_id <> c.company_id then return null; end if;
  -- Also nothing for a signed-in person whose company is suspended, or during maintenance.
  if p_user = auth.uid() and not public.is_active_user() then return null; end if;
  if c.reporter_id = p_user then return 'reporter'; end if;
  -- The reported employee learns of a case only through an approved NTE.
  if c.accused_id = p_user then
    return case when public.notice_issued(c.status) then 'accused' end;
  end if;
  if p.role = 'hr' and not public.is_involved(c, p_user) then return 'hr'; end if;
  if (c.approver_id = p_user and not public.is_involved(c, p_user))
     or public.is_eligible_approver(c.id, p_user) then
    return 'approver';
  end if;
  if exists (select 1 from public.case_participants cp
             where cp.case_id = c.id and cp.user_id = p_user) then
    return 'participant';
  end if;
  return null;
end
$function$;

create or replace function public.can_view_case(p_case_id uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and c.company_id = public.my_company_id() and public.is_active_user() and (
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
$function$;

create or replace function public.is_case_staff(p_case_id uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and c.company_id = public.my_company_id() and public.is_active_user()
      and auth.uid() <> c.reporter_id and auth.uid() <> c.accused_id
      and not (auth.uid() = any (c.involved_ids))
      and (
        public.is_hr()
        or c.approver_id = auth.uid()
        or public.is_eligible_approver(c.id, auth.uid())
      )
  )
$function$;

create or replace function public.is_eligible_approver(p_case_id uuid, p_user uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.cases c
    join public.profiles p on p.id = p_user
    where c.id = p_case_id and p.company_id = c.company_id
      and p.active and p.role <> 'admin' and p.approver_tagged
      and p_user <> c.reporter_id and p_user <> c.accused_id
      and not (p_user = any (c.involved_ids))
      and not exists (
        select 1 from public.case_participants cp
        where cp.case_id = c.id and cp.user_id = p_user
      )
  )
$function$;

create or replace function public.eligible_approver_ids(p_case_id uuid)
returns setof uuid
language sql
stable security definer
set search_path = ''
as $function$
  select p.id from public.profiles p
  where p.company_id = (select c.company_id from public.cases c where c.id = p_case_id)
    and public.is_eligible_approver(p_case_id, p.id)
$function$;

create or replace function public.pick_hr(p_reporter uuid, p_accused uuid, p_involved uuid[])
returns uuid
language sql
stable security definer
set search_path = ''
as $function$
  select p.id from public.profiles p
  where p.role = 'hr' and p.active
    and p.company_id = (select r.company_id from public.profiles r where r.id = p_reporter)
    and p.id <> p_reporter and p.id <> p_accused and not (p.id = any (p_involved))
  order by (select count(*) from public.cases c
            where c.assigned_hr_id = p.id and public.is_open_status(c.status)),
           p.user_code
  limit 1
$function$;

create or replace function public.request_approval(p_case uuid, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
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
           where p.role = 'hr' and p.active and p.company_id = c.company_id and not public.is_involved(c, p.id) loop
    perform public.notify(a, p_case, 'No approver available',
      c.code || ' has no available approver. Give someone the Approver privilege to review it.',
      null); -- no preference: HR must act, so this is always sent
  end loop;
end
$function$;

create or replace function public.notify(p_user uuid, p_case uuid, p_title text, p_body text, p_pref text)
returns void
language sql
security definer
set search_path = ''
as $function$
  insert into public.notifications (user_id, case_id, title, body)
  select p.id, p_case, p_title, p_body from public.profiles p
  where p.id = p_user and p.company_id = public.default_company_id() and p.active and coalesce((p.notification_prefs ->> p_pref)::boolean, true)
$function$;

-- ---------------------------------------------------------------------------
-- Cases
-- ---------------------------------------------------------------------------

create or replace function public.list_cases()
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(public.case_summary_json(c, auth.uid(), x.rel)
    || jsonb_build_object('categoryId', coalesce(c.category_id::text, 'other'),
                          'departmentId', coalesce(c.department_id::text, 'other'))
    -- The reported employee sees a case only as a notice to them.
    || case when x.rel = 'accused' then jsonb_build_object('accusedName', null) else '{}'::jsonb end
    order by c.updated_at desc), '[]'::jsonb)
  from public.cases c
  cross join lateral (select public.case_relation(c, auth.uid()) rel) x
  where c.company_id = (select public.my_company_id()) and x.rel is not null
$function$;

create or replace function public.get_recent_activity()
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(e order by at desc), '[]'::jsonb) from (
    select jsonb_build_object('id', l.id, 'caseId', c.id, 'caseCode', c.code,
      'at', public.iso(l.at), 'action', l.action,
      'actorLabel', public.actor_label(c, l.actor_id, auth.uid(), x.rel)) e, l.at
    from public.cases c
    cross join lateral (select public.case_relation(c, auth.uid()) rel) x
    join public.case_log l on l.case_id = c.id
    where c.company_id = (select public.my_company_id()) and x.rel is not null and public.audience_ok(l.audience, x.rel)
    order by l.at desc
    limit 200) q
$function$;

create or replace function public.list_activity_log(p_filter text default 'all')
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
begin
  if public.my_role() is distinct from 'hr' or not public.is_active_user() then
    raise exception 'Only HR can view the activity log.';
  end if;
  return coalesce((
    select jsonb_agg(e order by e ->> 'at' desc)
    from (
      select e from (
        select jsonb_build_object(
            'id', l.id, 'at', public.iso(l.at), 'action', l.action,
            'actorLabel', public.actor_label(c, l.actor_id, me, r.rel),
            'actorRole', case when l.actor_id = c.reporter_id and r.rel <> 'hr' then 'employee'
                              else coalesce(a.role::text, 'system') end,
            'actorIsApprover', not (l.actor_id = c.reporter_id and r.rel <> 'hr')
                               and coalesce(a.role <> 'admin' and a.approver_tagged, false),
            'isMine', l.actor_id is not distinct from me,
            'caseId', c.id, 'caseCode', c.code) e
        from public.cases c
        cross join lateral (select public.case_relation(c, me) rel) r
        join public.case_log l on l.case_id = c.id
        left join public.profiles a on a.id = l.actor_id
        where c.company_id = (select public.my_company_id()) and r.rel is not null and public.audience_ok(l.audience, r.rel)
        union all
        select jsonb_build_object(
            'id', au.id, 'at', public.iso(au.at), 'action', au.action,
            'actorLabel', case when au.actor_id = me then 'You'
                               when a.id is not null then a.name
                               when au.personal and au.actor_id is not null then 'Former user'
                               when au.personal then 'Hear' else 'System' end,
            'actorRole', coalesce(a.role::text, 'system'),
            'actorIsApprover', coalesce(a.role <> 'admin' and a.approver_tagged, false),
            'isMine', au.actor_id is not distinct from me,
            'caseId', null, 'caseCode', null)
        from public.audit_log au
        left join public.profiles a on a.id = au.actor_id
        where au.company_id = (select public.my_company_id())
          and (not au.personal or a.role is distinct from 'admin')
      ) all_rows
      where case coalesce(p_filter, 'all')
        when 'mine' then (e ->> 'isMine')::boolean
        when 'employee' then e ->> 'actorRole' = 'employee'
        when 'approver' then (e ->> 'actorIsApprover')::boolean
        else true end
      order by e ->> 'at' desc
      limit 200
    ) top), '[]'::jsonb);
end
$function$;

create or replace function public.get_dashboard()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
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
  co uuid := public.my_company_id();
  base jsonb;
begin
  select * into p from public.profiles where id = me and active and company_id = co;
  if p.id is null then raise exception 'Your session ended. Sign in again to continue.'; end if;
  if p.role = 'admin' then
    return jsonb_build_object(
      'open', (select count(*) from public.cases where company_id = co and public.is_open_status(status)),
      'awaitingExplanation', (select count(*) from public.cases where company_id = co and status = 'nte_issued'),
      'closed', (select count(*) from public.cases where company_id = co and status in ('closed', 'rejected')),
      'needsAction', (select count(*) from public.cases
                      where company_id = co and assigned_hr_id is null and public.is_open_status(status)),
      'extra', jsonb_build_array(
        jsonb_build_object('label', 'Active users',
          'value', (select count(*) from public.profiles where company_id = co and active)),
        jsonb_build_object('label', 'HR accounts',
          'value', (select count(*) from public.profiles where company_id = co and role = 'hr' and active)),
        jsonb_build_object('label', 'Pending invitations',
          'value', (select count(*) from public.invitations where company_id = co and accepted_at is null))));
  end if;

  for c in select * from public.cases where company_id = co loop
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
$function$;

create or replace function public.get_stats(p_from date default null, p_to date default null, p_category uuid default null)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  me public.profiles;
  result jsonb;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or not me.active or public.my_company_id() is null
     or (me.role = 'employee' and not me.approver_tagged) then
    raise exception 'Statistics are available to HR, approvers and the System Admin.';
  end if;
  with cs as (
    select c.*, public.case_category(c) cat, public.case_department(c) dep
    from public.cases c
    where c.company_id = public.my_company_id()
      and (p_from is null or (c.created_at at time zone 'UTC')::date >= p_from)
      and (p_to is null or (c.created_at at time zone 'UTC')::date <= p_to)
      and (p_category is null or c.category_id = p_category)
  ), months as (
    select to_char(m, 'YYYY-MM') k
    from generate_series(date_trunc('month', now() at time zone 'UTC') - interval '5 months',
                         date_trunc('month', now() at time zone 'UTC'), interval '1 month') m
  )
  select jsonb_build_object(
    'total', (select count(*) from cs),
    'byStatus', coalesce((select jsonb_agg(jsonb_build_object('label', s, 'value', n)
                 order by n desc, s) from (select status::text s, count(*) n from cs group by 1) x),
                 '[]'::jsonb),
    'byCategory', coalesce((select jsonb_agg(jsonb_build_object('label', s, 'value', n)
                 order by n desc, s) from (select cat s, count(*) n from cs group by 1) x), '[]'::jsonb),
    'byDepartment', coalesce((select jsonb_agg(jsonb_build_object('label', s, 'value', n)
                 order by n desc, s) from (select dep s, count(*) n from cs group by 1) x), '[]'::jsonb),
    'byMonth', (select jsonb_agg(jsonb_build_object('label', months.k, 'value',
                 (select count(*) from cs where to_char(cs.created_at at time zone 'UTC', 'YYYY-MM') = months.k))
                 order by months.k) from months),
    'avgDaysToClose', (select round(avg(extract(epoch from closed_at - created_at) / 86400))
                       from cs where status = 'closed' and closed_at is not null))
  into result;
  return result;
end
$function$;

create or replace function public.export_case_rows(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  my public.hear_role := public.my_role();
  rows jsonb;
  n integer;
begin
  if my is null or my not in ('hr', 'admin') or not public.is_active_user() then
    raise exception 'Only HR and the System Admin can export case data.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'code', c.code, 'status', c.status, 'category', public.case_category(c),
      'subcategory', public.case_subcategory(c), 'severity', c.severity,
      'department', public.case_department(c),
      'location', case when c.location_id is null then 'I can''t remember'
        else coalesce((select name from public.locations where id = c.location_id), '') end,
      'incidentDate', to_char(c.incident_date_from, 'YYYY-MM-DD'),
      'filed', to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD'),
      'lastUpdate', to_char(c.updated_at at time zone 'UTC', 'YYYY-MM-DD'),
      'approverNumber', (select approver_number from public.profiles where id = c.approver_id),
      'reportedPerson', case when my = 'hr' then
        coalesce((select name from public.profiles where id = c.accused_id), '') end,
      'assignedHr', case when my = 'hr' then
        coalesce((select name from public.profiles where id = c.assigned_hr_id), '') end)
    order by case when my = 'hr' then array_position(p_ids, c.id) end, c.created_at), '[]'::jsonb)
  into rows
  from public.cases c
  where c.company_id = public.my_company_id()
    and (my = 'admin'
      or (c.id = any (coalesce(p_ids, '{}')) and public.case_relation(c, me) = 'hr'));
  n := jsonb_array_length(rows);
  perform public.write_audit('Exported ' || n || ' case(s) to CSV');
  return rows;
end
$function$;

create or replace function public.count_pending_approvals(p_user uuid)
returns integer
language plpgsql
stable security definer
set search_path = ''
as $function$
begin
  if not public.is_hr() then
    raise exception 'Only HR can change the Approver privilege.';
  end if;
  return (select count(*) from public.cases c
          where c.company_id = public.my_company_id()
            and c.status in ('pending_approval', 'nte_review', 'nod_review')
            and public.is_eligible_approver(c.id, p_user));
end
$function$;

create or replace function public.submit_report(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  r public.hear_role := public.my_role();
  last_hour integer;
  last_day integer;
  oldest timestamptz;
  accused public.profiles;
  v_people jsonb := null;
  person jsonb;
  emp public.profiles;
  pname text;
  prole text;
  pother text;
  involved uuid[] := '{}';
  cat public.categories;
  cat_id uuid;
  sub text := coalesce(p ->> 'subcategory', '');
  src_id uuid;
  loc_id uuid;
  dep_id uuid;
  date_from date;
  date_to date;
  today date := ((now() at time zone 'UTC') + interval '14 hours')::date; -- today anywhere
  descr text := trim(coalesce(p ->> 'description', ''));
  v_policy jsonb := null;
  coc public.coc_versions;
  sec jsonb;
  links jsonb := coalesce(p -> 'evidenceLinks', '[]'::jsonb);
  link text;
  new_code text;
  terms integer;
  hr uuid;
  c public.cases;
  cat_label text;
  co uuid := public.my_company_id();
begin
  if me is null or not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  if r = 'admin' then
    raise exception 'System Admin accounts cannot file reports. Use a personal account.';
  end if;
  if coalesce((p ->> 'termsAccepted')::boolean, false) is not true then
    raise exception 'Confirm this report is true and agree to the Terms and Conditions before submitting.';
  end if;

  -- Rate limit (anti-spam): 3 an hour, 10 a day.
  select count(*), min(created_at) into last_hour, oldest from public.cases
  where reporter_id = me and created_at > now() - interval '1 hour';
  if last_hour >= 3 then
    raise exception 'You''ve filed 3 reports in the last hour. You can file again after %.',
      to_char((oldest + interval '1 hour') at time zone 'Asia/Manila', 'FMHH12:MI AM');
  end if;
  select count(*) into last_day from public.cases
  where reporter_id = me and created_at > now() - interval '24 hours';
  if last_day >= 10 then raise exception 'You''ve reached the limit of 10 reports in 24 hours.'; end if;

  if coalesce(p ->> 'severity', '') not in ('low', 'medium', 'high', 'critical') then
    raise exception 'Choose how serious this is.';
  end if;

  select * into accused from public.profiles
  where id = public.try_uuid(p ->> 'accusedId') and company_id = co and active;
  if accused.id is null then raise exception 'Choose the person you are reporting from the list.'; end if;
  if accused.id = me then raise exception 'You cannot report yourself.'; end if;

  if jsonb_typeof(p -> 'people') = 'array' then
    v_people := '[]'::jsonb;
    for person in select * from jsonb_array_elements(p -> 'people') loop
      prole := person ->> 'role';
      if prole is null or prole not in ('witness', 'affected', 'co_respondent', 'other') then
        raise exception 'Choose a role for each person.';
      end if;
      emp := null;
      if coalesce(person ->> 'employeeId', '') <> '' then
        select * into emp from public.profiles
        where id = public.try_uuid(person ->> 'employeeId') and company_id = co and active and role <> 'admin';
        if emp.id is null then raise exception 'Choose a valid employee.'; end if;
        if emp.id = me or emp.id = accused.id then
          raise exception 'The reporter and reported person are already listed separately.';
        end if;
      end if;
      pname := coalesce(emp.name, trim(coalesce(person ->> 'name', '')));
      if length(pname) = 0 then raise exception 'Enter a name for each person.'; end if;
      pother := case when prole = 'other' then trim(coalesce(person ->> 'roleOther', '')) else '' end;
      if prole = 'other' and length(pother) = 0 then
        raise exception 'Describe the person''s role when choosing Other.';
      end if;
      v_people := v_people || jsonb_build_object('employeeId', emp.id, 'name', pname,
        'role', prole, 'roleOther', pother);
      if emp.id is not null and not (emp.id = any (involved)) then involved := involved || emp.id; end if;
    end loop;
  else
    select coalesce(array_agg(distinct x), '{}') into involved
    from (select public.try_uuid(v) x from jsonb_array_elements_text(coalesce(p -> 'involvedIds', '[]')) v) q
    where x is not null and x <> accused.id and x <> me;
    if exists (select 1 from unnest(involved) x
               where not exists (select 1 from public.profiles where id = x and company_id = co and active)) then
      raise exception 'One of the persons involved is not a valid account.';
    end if;
  end if;

  if p ->> 'categoryId' = 'other' then
    if length(trim(coalesce(p ->> 'categoryOther', ''))) < 3 then
      raise exception 'Describe the category in the "Other" field.';
    end if;
    sub := 'Other';
  else
    select * into cat from public.categories where id = public.try_uuid(p ->> 'categoryId') and company_id = co and active;
    if cat.id is null then raise exception 'Choose a category from the list.'; end if;
    if sub <> 'Other' and not (sub = any (cat.subcategories)) then
      raise exception 'That subcategory does not belong to the chosen category.';
    end if;
    cat_id := cat.id;
    if sub = 'Other' and length(trim(coalesce(p ->> 'subcategoryOther', ''))) < 3 then
      raise exception 'Describe the subcategory in the "Other" field.';
    end if;
  end if;

  if p ->> 'sourceId' = 'other' then
    if length(trim(coalesce(p ->> 'sourceOther', ''))) not between 3 and 300 then
      raise exception 'Describe how you know about this (3–300 characters).';
    end if;
  else
    select id into src_id from public.sources where id = public.try_uuid(p ->> 'sourceId') and company_id = co and active;
    if src_id is null then raise exception 'Tell us how you know about this.'; end if;
  end if;

  if coalesce(p ->> 'locationId', '') <> 'unknown' then
    select id into loc_id from public.locations where id = public.try_uuid(p ->> 'locationId') and company_id = co and active;
    if loc_id is null then raise exception 'Choose where it happened.'; end if;
  end if;

  if p ->> 'departmentId' = 'other' then
    if length(trim(coalesce(p ->> 'departmentOther', ''))) < 2 then
      raise exception 'Enter the department name.';
    end if;
  else
    select id into dep_id from public.departments where id = public.try_uuid(p ->> 'departmentId') and company_id = co and active;
    if dep_id is null then raise exception 'Choose a department.'; end if;
  end if;

  if coalesce(p ->> 'incidentDateFrom', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Enter the incident date.';
  end if;
  date_from := (p ->> 'incidentDateFrom')::date;
  if date_from > today then raise exception 'The incident date cannot be in the future.'; end if;
  if coalesce(p ->> 'incidentDateTo', '') <> '' then
    date_to := (p ->> 'incidentDateTo')::date;
    if date_to > today then raise exception 'The end date cannot be in the future.'; end if;
    if date_to < date_from then raise exception 'The end date must be on or after the start date.'; end if;
  end if;

  if length(descr) < 50 then
    raise exception 'Describe what happened in at least 50 characters.';
  end if;
  if length(descr) > 3000 then raise exception 'Keep the description under 3000 characters.'; end if;

  -- Snapshot the chosen section, so later Code of Conduct versions never change this report.
  if coalesce(p ->> 'policySectionId', '') <> '' then
    select * into coc from public.coc_versions where company_id = co order by version desc limit 1;
    select s into sec from jsonb_array_elements(coalesce(coc.sections, '[]')) s
    where s ->> 'id' = p ->> 'policySectionId' limit 1;
    if sec is null then
      raise exception 'That Code of Conduct section is no longer published. Choose the policy concerned again.';
    end if;
    v_policy := jsonb_build_object('sectionId', sec ->> 'id', 'number', sec ->> 'number',
      'title', sec ->> 'title', 'version', coc.version);
  end if;

  if jsonb_typeof(links) <> 'array' or jsonb_array_length(links) > 5 then
    raise exception 'Attach up to 5 evidence links.';
  end if;
  for link in select * from jsonb_array_elements_text(links) loop
    if length(link) > 2048 or link !~ '^https?://[^\s/@]+(/\S*)?$' then
      raise exception 'Enter a valid evidence link starting with https:// or http://.';
    end if;
  end loop;

  select max(version) into terms from public.terms_versions where company_id = co;

  loop
    new_code := 'HEAR-' || to_char(now() at time zone 'UTC', 'YY') || '-' || public.rand_code(4);
    exit when not exists (select 1 from public.cases x where x.code = new_code);
  end loop;
  hr := public.pick_hr(me, accused.id, involved);

  insert into public.cases (
    code, reporter_id, accused_id, involved_ids, people,
    category_id, category_other, subcategory, subcategory_other, severity,
    source_id, source_other, incident_date_from, incident_date_to,
    location_id, department_id, department_other, description, approver_id, assigned_hr_id,
    status, reporter_name_visibility, policy, terms_version, terms_accepted_at)
  values (
    new_code, me, accused.id, involved, coalesce(v_people, '[]'),
    cat_id, trim(coalesce(p ->> 'categoryOther', '')), sub,
    trim(coalesce(p ->> 'subcategoryOther', '')), (p ->> 'severity')::public.severity,
    src_id, case when src_id is null then trim(coalesce(p ->> 'sourceOther', '')) else '' end,
    date_from, date_to, loc_id, dep_id, trim(coalesce(p ->> 'departmentOther', '')), descr,
    null, hr, 'pending_approval',
    coalesce((select reporter_name_visibility from public.company_settings where company_id = co), 'hidden'),
    v_policy, terms, now())
  returning * into c;

  insert into public.case_evidence (case_id, file_name, mime, size, url, uploader_id)
  select c.id, l, 'text/uri-list', 0, l, me from jsonb_array_elements_text(links) l;

  perform public.add_case_log(c.id, 'Report filed', me, 'reporter', 'Report received');
  cat_label := public.case_category(c);
  if hr is not null then
    perform public.add_case_log(c.id, 'Assigned to ' || (select name from public.profiles where id = hr),
      null, 'staff');
    perform public.notify(hr, c.id, 'New report filed',
      c.code || ' (' || cat_label || ') was assigned to you and is awaiting approver review.',
      'newReports');
  else
    perform public.add_case_log(c.id, 'No HR officer without a conflict is available', null, 'staff');
    perform public.notify(a.id, null, 'A case needs an HR officer',
      c.code || ' could not be assigned: every HR account is part of the report. Invite another HR officer.',
      'newReports')
    from public.profiles a where a.company_id = co and a.role = 'admin';
  end if;
  perform public.request_approval(c.id, 'New report to review',
    c.code || ' (' || cat_label || ') is waiting for an approver''s decision.');

  -- The reporter's screen sends the reported employee a notice email (H-016).
  return jsonb_build_object('id', c.id, 'code', c.code,
    'reported', jsonb_build_object('name', accused.name, 'email', accused.email));
end
$function$;

create or replace function public.decide_document(p_doc uuid, p_approve boolean, p_remarks text, p_sign boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  d public.case_documents;
  c public.cases;
  rel text;
  remarks text := trim(coalesce(p_remarks, ''));
  label text;
  by_name text;
  sig jsonb;
  v_days integer := 5; -- NTE_DEADLINE_DAYS in src/lib/types.ts
begin
  select * into d from public.case_documents where id = p_doc and company_id = public.my_company_id();
  if d.id is null then raise exception 'Document not found.'; end if;
  select * into c from public.cases where id = d.case_id for update;
  select * into d from public.case_documents where id = p_doc;
  rel := public.case_relation(c, me);
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  label := public.doc_label(d.kind);

  if d.status <> 'pending_approval' then
    select name into by_name from public.profiles
    where id = public.try_uuid(d.approval ->> 'byId');
    if by_name is not null then
      raise exception 'This % was already decided by %. Refresh to see the latest version.', label, by_name;
    end if;
    raise exception 'This % was already %. Refresh to see the latest version.', label,
      case when d.status = 'approved' then 'approved' else 'decided' end;
  end if;
  if not (public.case_perms(c, me, rel) ->> 'decideDocument')::boolean then
    raise exception 'Only an approver who is not part of this case can approve its notices.';
  end if;
  if not p_approve and length(remarks) < 10 then
    raise exception 'Explain what HR should revise (at least 10 characters).';
  end if;
  if coalesce(p_sign, false) then
    sig := public.my_signature_stamp();
    if sig is null then raise exception 'Save your eSignature in Settings first.'; end if;
  end if;

  update public.case_documents set
    status = case when p_approve then 'approved'::public.doc_status else 'rejected' end,
    approval = jsonb_build_object('byId', me, 'at', public.iso(now()),
      'decision', case when p_approve then 'approved' else 'rejected' end,
      'remarks', remarks, 'signature', sig)
  where id = d.id;

  if not p_approve then
    update public.cases set
      status = case when d.kind = 'nte' then 'investigation'::public.case_status
                    else 'explanation_received' end,
      updated_at = now(), version = version + 1
    where id = c.id;
    perform public.add_case_log(c.id, label || ' v' || d.version || ' returned for revision: ' || remarks,
      me, 'staff');
    if c.assigned_hr_id is not null then
      perform public.notify(c.assigned_hr_id, c.id, upper(d.kind::text) || ' returned for revision',
        c.code || ': ' || remarks, 'approvals');
    end if;
  elsif d.kind = 'nte' then
    update public.cases set status = 'nte_issued', nte_due_at = now() + make_interval(days => v_days),
      updated_at = now(), version = version + 1
    where id = c.id;
    perform public.add_case_log(c.id, 'NTE approved and issued', me, 'all',
      'Notice issued to the concerned employee');
    perform public.notify(c.accused_id, c.id, 'You received a Notice to Explain',
      'Read the notice for ' || c.code || ' and submit your explanation within ' || v_days || ' days.',
      'statusChanges');
    perform public.notify(c.reporter_id, c.id, 'Your report moved forward',
      c.code || ': a notice was issued.', 'statusChanges');
    if c.assigned_hr_id is not null then
      perform public.notify(c.assigned_hr_id, c.id, 'NTE approved',
        c.code || ': the NTE was issued. The explanation is due in ' || v_days || ' days.', 'approvals');
    end if;
  else
    update public.cases set status = 'closed', closed_at = now(),
      resolution_summary = d.fields ->> 'resolutionSummary',
      updated_at = now(), version = version + 1
    where id = c.id;
    perform public.add_case_log(c.id, 'NOD approved and issued; case closed', me, 'all',
      'Decision issued and case closed');
    perform public.notify(c.accused_id, c.id, 'You received a Notice of Decision',
      c.code || ': read the decision.', 'statusChanges');
    perform public.notify(c.reporter_id, c.id, 'Your report is closed',
      c.code || ' was resolved. Thank you for speaking up.', 'statusChanges');
    if c.assigned_hr_id is not null then
      perform public.notify(c.assigned_hr_id, c.id, 'NOD approved', c.code || ' is now closed.',
        'approvals');
    end if;
  end if;
end
$function$;

create or replace function public.add_participant(p_case uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  t public.profiles;
begin
  select * into c from public.cases where id = p_case;
  if not (public.case_perms(c, me, rel) ->> 'manageParticipants')::boolean then
    raise exception 'Only HR can add people to the case chat.';
  end if;
  select * into t from public.profiles where id = p_user and company_id = public.my_company_id() and active;
  if t.id is null then raise exception 'Choose an active account.'; end if;
  if exists (select 1 from public.case_participants where case_id = c.id and user_id = t.id) then
    raise exception '% is already in the chat.', t.name;
  end if;
  insert into public.case_participants (case_id, user_id) values (c.id, t.id);
  perform public.touch_case(c.id);
  perform public.add_case_log(c.id,
    case when t.id = c.reporter_id then 'Reporter' else t.name end || ' added to the case chat',
    me, 'staff');
  perform public.notify(t.id, c.id, 'Added to a case chat',
    'HR added you to the chat for ' || c.code || '.', 'messages');
end
$function$;

create or replace function public.invite_to_case(p_case uuid, p_user uuid, p_email text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  t public.profiles;
  em text := lower(trim(coalesce(p_email, '')));
  inv public.case_invites;
begin
  select * into c from public.cases where id = p_case;
  if not (public.case_perms(c, me, rel) ->> 'manageParticipants')::boolean then
    raise exception 'Only HR can invite people to a case.';
  end if;
  if p_role is null or p_role not in ('witness', 'approver', 'involved') then
    raise exception 'Choose a role for this invitation.';
  end if;
  if p_user is not null then
    select * into t from public.profiles where id = p_user and company_id = public.my_company_id();
  else
    select * into t from public.profiles where email = em and company_id = public.my_company_id();
  end if;
  if t.id is null or not t.active then
    return jsonb_build_object('sent', false, 'message',
      coalesce(nullif(t.name, ''), nullif(em, ''), 'That person')
      || ' doesn''t have a Hear account yet, so they weren''t sent an invitation.');
  end if;
  if t.role = 'admin' then raise exception 'System Admin accounts are not invited to a case.'; end if;
  if exists (select 1 from public.case_participants where case_id = c.id and user_id = t.id) then
    raise exception '% is already in this case.', t.name;
  end if;
  if exists (select 1 from public.case_invites where case_id = c.id and user_id = t.id
             and removed_at is null and accepted_at is null) then
    raise exception 'An invitation for % is already pending.', t.name;
  end if;
  insert into public.case_invites (case_id, user_id, email, name, role, token, invited_by)
  values (c.id, t.id, t.email, t.name, p_role, public.rand_code(20), me)
  returning * into inv;
  perform public.add_case_log(c.id,
    t.name || ' was invited to the case as ' || public.invite_role_label(p_role), me, 'staff');
  return jsonb_build_object('sent', true,
    'invite', public.invite_json(inv) || jsonb_build_object('code', c.code));
end
$function$;

create or replace function public.get_case_invite(p_token text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  inv public.case_invites;
  c public.cases;
begin
  if not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  select * into inv from public.case_invites where token = upper(trim(coalesce(p_token, '')))
    and company_id = public.my_company_id();
  if inv.id is null or inv.removed_at is not null then
    return jsonb_build_object('state', 'inactive');
  end if;
  if inv.user_id <> auth.uid() then return jsonb_build_object('state', 'wrong-user'); end if;
  if inv.accepted_at is not null then
    return jsonb_build_object('state', 'accepted', 'caseId', inv.case_id);
  end if;
  select * into c from public.cases where id = inv.case_id;
  if c.id is null then return jsonb_build_object('state', 'inactive'); end if;
  return jsonb_build_object('state', 'pending', 'caseId', c.id, 'code', c.code, 'role', inv.role,
    'invitedBy', coalesce((select name from public.profiles where id = inv.invited_by), 'HR'));
end
$function$;

create or replace function public.accept_case_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  inv public.case_invites;
  c public.cases;
begin
  if not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  select * into inv from public.case_invites where token = upper(trim(coalesce(p_token, '')))
    and company_id = public.my_company_id();
  if inv.id is null or inv.removed_at is not null then
    raise exception 'This invitation is no longer active.';
  end if;
  if inv.user_id <> me then raise exception 'You don''t have access to this case.'; end if;
  select * into c from public.cases where id = inv.case_id;
  if c.id is null then raise exception 'This invitation is no longer active.'; end if;
  update public.case_invites set accepted_at = now() where id = inv.id and accepted_at is null;
  insert into public.case_participants (case_id, user_id) values (c.id, me)
  on conflict do nothing;
  perform public.touch_case(c.id);
  perform public.add_case_log(c.id,
    (select name from public.profiles where id = me) || ' joined the case', me, 'staff');
  return jsonb_build_object('caseId', c.id);
end
$function$;

create or replace function public.my_pending_case_invites()
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'token', i.token, 'caseId', c.id, 'code', c.code, 'role', i.role,
      'invitedBy', coalesce((select name from public.profiles where id = i.invited_by), 'HR'))
    order by i.created_at desc), '[]'::jsonb)
  from public.case_invites i
  join public.cases c on c.id = i.case_id
  where i.company_id = (select public.my_company_id()) and i.user_id = auth.uid() and i.removed_at is null and i.accepted_at is null
    and public.is_active_user()
$function$;

create or replace function public.remove_case_invite(p_invite uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  inv public.case_invites;
  rel text;
  c public.cases;
begin
  select * into inv from public.case_invites where id = p_invite and company_id = public.my_company_id();
  if inv.id is null then raise exception 'This invitation is no longer active.'; end if;
  rel := public.case_rel_or_fail(inv.case_id);
  select * into c from public.cases where id = inv.case_id;
  if not (public.case_perms(c, me, rel) ->> 'manageParticipants')::boolean then
    raise exception 'Only HR can remove a case invitation.';
  end if;
  update public.case_invites set removed_at = now() where id = inv.id and removed_at is null;
  delete from public.case_participants where case_id = c.id and user_id = inv.user_id;
  perform public.touch_case(c.id);
  perform public.add_case_log(c.id, inv.name || ' was removed from the case invitation', me, 'staff');
end
$function$;

create or replace function public.email_to_send(p_kind text, p_ref text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  me public.profiles;
  t public.profiles;
  c public.cases;
  inv public.case_invites;
  ref text := trim(coalesce(p_ref, ''));
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or not public.is_active_user() then
    raise exception 'Sign in again to send this email.';
  end if;

  if p_kind = 'account' then
    if me.role not in ('admin', 'hr') then
      raise exception 'You cannot send invitations.';
    end if;
    select * into t from public.profiles
    where email = lower(ref) and company_id = me.company_id;
    if t.id is null or not t.must_change_password then
      raise exception 'This account no longer has a temporary password to send.';
    end if;
    return jsonb_build_object('to', t.email, 'name', t.name, 'role', t.role,
                              'invitedBy', me.name);

  elsif p_kind = 'case' then
    select * into inv from public.case_invites
    where token = ref and company_id = me.company_id and accepted_at is null and removed_at is null;
    if inv.id is null then
      raise exception 'This invitation was accepted or removed.';
    end if;
    select * into c from public.cases where id = inv.case_id;
    if not (public.case_perms(c, me.id, public.case_rel_or_fail(c.id)) ->> 'manageParticipants')::boolean then
      raise exception 'Only HR can invite people to a case.';
    end if;
    return jsonb_build_object('to', inv.email, 'name', inv.name, 'role', inv.role,
                              'invitedBy', me.name, 'code', c.code, 'caseId', c.id,
                              'token', inv.token);

  elsif p_kind = 'reported' then
    select * into c from public.cases where code = upper(ref) and reporter_id = me.id;
    if c.id is null then
      raise exception 'Only the person who filed this report can send this notice.';
    end if;
    select * into t from public.profiles where id = c.accused_id;
    return jsonb_build_object('to', t.email, 'name', t.name, 'code', c.code);
  end if;

  raise exception 'This email cannot be sent.';
end
$function$;

-- ---------------------------------------------------------------------------
-- People, accounts and numbering
-- ---------------------------------------------------------------------------

create or replace function public.list_people()
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(public.person_ref(p.id) order by p.name), '[]'::jsonb)
  from public.profiles p
  where p.company_id = (select public.my_company_id()) and public.is_active_user() and p.active and p.id <> auth.uid()
$function$;

create or replace function public.list_approvers()
returns table(id uuid, user_code text, name text, role public.hear_role, department text, "position" text, approver_number integer)
language sql
stable security definer
set search_path = ''
as $function$
  select p.id, p.user_code, p.name, p.role, d.name, p.position, p.approver_number
  from public.profiles p
  left join public.departments d on d.id = p.department_id
  where p.company_id = (select public.my_company_id()) and public.is_active_user() and p.active and p.role <> 'admin' and p.approver_tagged
  order by p.approver_number
$function$;

create or replace function public.set_approver_privilege(p_user uuid, p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target public.profiles;
begin
  if not public.is_hr() then
    raise exception 'Only HR can change the Approver privilege.';
  end if;
  select * into target from public.profiles where id = p_user and company_id = public.my_company_id() for update;
  if not found then
    raise exception 'Account not found.';
  end if;
  if target.role = 'admin' then
    raise exception 'System Admin accounts cannot be approvers.';
  end if;
  if not target.active then
    raise exception 'Reactivate this account before changing the Approver privilege.';
  end if;
  if target.approver_tagged = coalesce(p_on, false) then
    return;
  end if;
  update public.profiles set approver_tagged = coalesce(p_on, false) where id = p_user;
end
$function$;

create or replace function public.invite_user(p_name text, p_email text, p_role public.hear_role, p_department_id uuid, p_give_approver boolean default false)
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor public.hear_role := public.my_role();
  em text := lower(trim(p_email));
  inv public.invitations;
begin
  if actor = 'admin' and p_role not in ('hr', 'employee') then
    raise exception 'The System Admin can invite HR and employees only.';
  elsif actor = 'hr' and p_role not in ('hr', 'employee') then
    raise exception 'HR can invite HR and employees only.';
  elsif actor is null or actor not in ('admin', 'hr') then
    raise exception 'You cannot send invitations.';
  end if;
  if coalesce(p_give_approver, false) and actor <> 'hr' then
    raise exception 'Only HR can give the Approver privilege.';
  end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Enter a valid email address.';
  end if;
  if exists (select 1 from public.profiles where email = em) then
    raise exception 'Someone already has an account with this email.';
  end if;
  if exists (select 1 from public.invitations where email = em
             and company_id = public.my_company_id() and accepted_at is null) then
    raise exception 'An invitation to this email is still pending.';
  end if;

  insert into public.invitations (email, name, role, department_id, invited_by, give_approver)
  values (em, trim(coalesce(p_name, '')), p_role, p_department_id, auth.uid(),
          coalesce(p_give_approver, false))
  returning * into inv;
  perform public.write_audit('Invited ' || em || ' as ' ||
    case p_role when 'hr' then 'HR' else 'Employee' end ||
    case when inv.give_approver then ' with the Approver privilege' else '' end);
  return inv;
end
$function$;

create or replace function public.create_account(p_name text, p_email text, p_role public.hear_role, p_department_id uuid, p_give_approver boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor public.hear_role := public.my_role();
  em text := lower(trim(coalesce(p_email, '')));
  nm text := trim(coalesce(p_name, ''));
  give boolean := coalesce(p_give_approver, false);
  inv public.invitations;
  temp text := 'Hear-' || public.rand_code(6);
  uid uuid := gen_random_uuid();
  p public.profiles;
begin
  if actor is null or actor not in ('admin', 'hr') or not public.is_active_user()
     or p_role is null or p_role not in ('hr', 'employee') then
    raise exception 'You cannot send invitations.';
  end if;
  if give and actor <> 'hr' then raise exception 'Only HR can give the Approver privilege.'; end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'Enter a valid email address.'; end if;
  if length(nm) < 2 then raise exception 'Enter the person''s full name.'; end if;
  if exists (select 1 from public.profiles where email = em)
     or exists (select 1 from auth.users where lower(email) = em) then
    raise exception 'Someone already has an account with this email.';
  end if;

  -- Reuse a pending invitation link for this email, so only one stays open.
  select * into inv from public.invitations where email = em and company_id = public.my_company_id()
    and accepted_at is null for update;
  if inv.id is not null then
    update public.invitations
    set name = nm, role = p_role, give_approver = give,
        department_id = coalesce(p_department_id, department_id)
    where id = inv.id returning * into inv;
  else
    insert into public.invitations (email, name, role, department_id, invited_by, give_approver)
    values (em, nm, p_role, p_department_id, auth.uid(), give)
    returning * into inv;
  end if;

  -- The auth user, confirmed (the invitation email proves the address). handle_new_user()
  -- turns the invitation into the profile and marks it accepted.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
    em, extensions.crypt(temp, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', nm, 'invite_token', inv.token), now(), now(),
    '', '', '', ''
  );
  insert into auth.identities (
    id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), uid, uid::text, 'email',
    jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true),
    null, now(), now()
  );

  perform set_config('hear.pw_write', 'on', true);
  update public.profiles set must_change_password = true where id = uid returning * into p;
  perform set_config('hear.pw_write', '', true);
  if p.id is null then raise exception 'The account could not be created. Try again.'; end if;

  perform public.write_audit('Invited ' || em || ' as '
    || case p_role when 'hr' then 'HR' else 'Employee' end
    || case when give then ' with the Approver privilege' else '' end);
  return jsonb_build_object('profile', to_jsonb(p), 'tempPassword', temp);
end
$function$;

create or replace function public.complete_temporary_password(p_new text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  p public.profiles;
  enc text;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or not p.active or public.my_company_id() is null then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  if not p.must_change_password then raise exception 'This account already has a password.'; end if;
  if length(coalesce(p_new, '')) < 8 then
    raise exception 'Use at least 8 characters for your new password.';
  end if;
  select encrypted_password into enc from auth.users where id = p.id;
  if enc is not null and extensions.crypt(p_new, enc) = enc then
    raise exception 'Choose a password that is different from the temporary one.';
  end if;
  update auth.users
  set encrypted_password = extensions.crypt(p_new, extensions.gen_salt('bf')), updated_at = now()
  where id = p.id;
  perform set_config('hear.pw_write', 'on', true);
  update public.profiles set must_change_password = false where id = p.id;
  perform set_config('hear.pw_write', '', true);
  perform public.write_audit('Chose a new password', true);
end
$function$;

create or replace function public.get_invitation(p_token text)
returns table(id uuid, email text, name text, role public.hear_role, give_approver boolean, token text, invited_by_label text, created_at timestamp with time zone, accepted_at timestamp with time zone)
language sql
stable security definer
set search_path = ''
as $function$
  select i.id, i.email, i.name, i.role, i.give_approver, i.token,
         coalesce(p.name, '—'), i.created_at, i.accepted_at
  from public.invitations i
  join public.companies c on c.id = i.company_id and c.status = 'active'
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token and i.accepted_at is null and not public.maintenance_enabled()
$function$;

create or replace function public.next_user_code(p_role public.hear_role, p_company uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prefix text := case p_role when 'admin' then 'ADM' when 'hr' then 'HR'
                             when 'employee' then 'EMP' else 'APR' end;
  n integer;
  co uuid := coalesce(p_company, public.default_company_id());
begin
  -- Serialise code assignment so two sign-ups never get the same number.
  perform pg_advisory_xact_lock(hashtext('hear_user_code_' || prefix || '_' || co));
  select coalesce(max(split_part(user_code, '-', 2)::integer), 0) + 1 into n
  from public.profiles where company_id = co and user_code like prefix || '-%';
  return prefix || '-' || lpad(n::text, 4, '0');
end
$function$;

create or replace function public.next_approver_number(p_company uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  n integer;
  co uuid := coalesce(p_company, public.default_company_id());
begin
  perform pg_advisory_xact_lock(hashtext('hear_approver_number_' || co));
  select coalesce(max(approver_number), 0) + 1 into n
  from public.profiles where company_id = co;
  return n;
end
$function$;

create or replace function public.assign_approver_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.approver_tagged and new.approver_number is null then
    new.approver_number := public.next_approver_number(new.company_id);
  end if;
  return new;
end
$function$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  inv public.invitations;
  v_name text := trim(coalesce(new.raw_user_meta_data ->> 'name', ''));
  v_token text := nullif(new.raw_user_meta_data ->> 'invite_token', '');
  v_role public.hear_role;
  v_approver boolean;
begin
  if v_token is null then
    raise exception 'Ask your HR team for an invitation.';
  end if;
  select * into inv from public.invitations
  where token = v_token and accepted_at is null
    and exists (select 1 from public.companies c
                where c.id = company_id and c.status = 'active')
  for update;
  if not found then
    raise exception 'This invitation link is invalid or was already used.';
  end if;
  if inv.email <> lower(new.email) then
    raise exception 'Use the email address the invitation was sent to.';
  end if;
  v_role := inv.role;
  v_approver := inv.give_approver and inv.role <> 'admin';
  update public.invitations set accepted_at = now() where id = inv.id;

  if length(v_name) < 2 then
    v_name := coalesce(nullif(trim(inv.name), ''), split_part(new.email, '@', 1));
  end if;
  if length(v_name) < 2 then
    v_name := 'New user';
  end if;

  insert into public.profiles (id, company_id, user_code, name, email, role, department_id,
                               position, approver_number, approver_tagged)
  values (
    new.id,
    inv.company_id,
    public.next_user_code(v_role, inv.company_id),
    v_name,
    lower(new.email),
    v_role,
    inv.department_id,
    case v_role when 'hr' then 'HR Officer' else 'Associate' end,
    case when v_approver then public.next_approver_number(inv.company_id) end,
    v_approver
  );

  insert into public.audit_log (company_id, actor_id, action)
  values (inv.company_id, new.id, v_name || ' created an account from an invitation' ||
                  case when v_approver then ' with the Approver privilege' else '' end);
  return new;
end
$function$;

create or replace function public.handle_new_user_terms()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if coalesce(new.raw_user_meta_data ->> 'accept_terms', '') = 'true' then
    perform set_config('hear.terms_write', 'on', true);
    update public.profiles
    set terms_accepted_version = (select max(t.version) from public.terms_versions t
                                  where t.company_id = profiles.company_id),
        terms_accepted_at = now()
    where id = new.id;
    perform set_config('hear.terms_write', '', true);
  end if;
  return new;
end
$function$;

create or replace function public.audit_account_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or auth.uid() = new.id then return new; end if;
  if new.active <> old.active then
    insert into public.audit_log (company_id, actor_id, action)
    values (new.company_id, auth.uid(), case when new.active then 'Reactivated ' else 'Deactivated ' end ||
                        new.name || ' (' || new.user_code || ')');
  elsif new.name <> old.name or new.position <> old.position
        or new.department_id is distinct from old.department_id then
    insert into public.audit_log (company_id, actor_id, action)
    values (new.company_id, auth.uid(), 'Edited ' || new.name || ' (' || new.user_code || ')');
  end if;
  return new;
end
$function$;

create or replace function public.audit_approver_privilege()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.audit_log (company_id, actor_id, action)
  values (new.company_id, auth.uid(),
          'Turned ' || case when new.approver_tagged then 'on' else 'off' end ||
          ' the Approver privilege for ' || new.name || ' (' || new.user_code || ')' ||
          case when new.approver_tagged then ' as Approver ' || new.approver_number else '' end);
  return new;
end
$function$;

-- ---------------------------------------------------------------------------
-- Report options
-- ---------------------------------------------------------------------------

create or replace function public.save_ref_item(p_kind text, p_id uuid, p_name text, p_subcategories text[] default null)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  label text := public.ref_label(p_kind);
  place boolean := p_kind in ('locations', 'departments');
  nm text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  subs text[];
  old_name text;
  same_name text;
  same_active boolean;
  co uuid := public.my_company_id();
begin
  perform public.need_ref_access(p_kind);
  if length(nm) = 0 then
    raise exception '%', case when place then 'Enter a ' || label || ' name.' else 'Enter a name.' end;
  end if;
  if not place and length(nm) < 2 then raise exception 'Enter a name.'; end if;
  if length(nm) > 120 then raise exception 'Keep the name under 120 characters.'; end if;
  if p_id is not null then
    execute format('select name from public.%I where id = $1 and company_id = $2', p_kind)
      into old_name using p_id, co;
    if old_name is null then raise exception 'Item not found.'; end if;
  end if;
  execute format('select name, active from public.%I where company_id = $3 and lower(name) = lower($1)
                    and id is distinct from $2 limit 1',
                 p_kind) into same_name, same_active using nm, p_id, co;
  if same_name is not null then
    if not same_active then
      raise exception '"%" already exists but is turned off. Turn it back on instead.', same_name;
    end if;
    raise exception '"%" already exists.', nm;
  end if;
  if p_subcategories is not null then
    select coalesce(array_agg(s order by pos), '{}') into subs from (
      select trim(x) s, min(o) pos from unnest(p_subcategories) with ordinality t(x, o)
      where trim(x) <> '' and lower(trim(x)) <> 'other' group by trim(x)) q;
  end if;
  if p_id is not null then
    if p_kind = 'categories' and subs is not null then
      update public.categories set name = nm, subcategories = subs
      where id = p_id and company_id = co;
    else
      execute format('update public.%I set name = $1 where id = $2 and company_id = $3', p_kind)
        using nm, p_id, co;
    end if;
    perform public.write_audit(format('Renamed %s "%s" to "%s"', label, old_name, nm));
  else
    if p_kind = 'categories' then
      insert into public.categories (name, subcategories) values (nm, coalesce(subs, '{}'));
    else
      execute format('insert into public.%I (name) values ($1)', p_kind) using nm;
    end if;
    perform public.write_audit(format('Added %s "%s"', label, nm));
  end if;
end
$function$;

create or replace function public.set_ref_active(p_kind text, p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  nm text;
begin
  perform public.need_ref_access(p_kind);
  -- Turn off, never delete: old cases keep their labels.
  execute format('update public.%I set active = $1 where id = $2 and company_id = $3 returning name', p_kind)
    into nm using p_active, p_id, public.my_company_id();
  if nm is null then raise exception 'Item not found.'; end if;
  perform public.write_audit(format('%s %s "%s"',
    case when p_active then 'Reactivated' else 'Deactivated' end, public.ref_label(p_kind), nm));
end
$function$;

-- ---------------------------------------------------------------------------
-- Settings, Code of Conduct and Terms
-- ---------------------------------------------------------------------------

create or replace function public.update_company_settings(p_visibility text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  prev public.name_visibility;
begin
  if public.my_role() is null or public.my_role() not in ('hr', 'admin')
     or not public.is_active_user() then
    raise exception 'Only HR or the System Admin can change company settings.';
  end if;
  select reporter_name_visibility into prev from public.company_settings
  where company_id = public.my_company_id();
  if p_visibility is null then
    return jsonb_build_object('reporterNameVisibility', coalesce(prev, 'hidden'));
  end if;
  if p_visibility not in ('hidden', 'shown') then raise exception 'Choose Hidden or Shown.'; end if;
  if prev is distinct from p_visibility::public.name_visibility then
    insert into public.company_settings (company_id, reporter_name_visibility, updated_at)
    values (public.my_company_id(), p_visibility::public.name_visibility, now())
    on conflict (company_id) do update
      set reporter_name_visibility = excluded.reporter_name_visibility, updated_at = now();
    perform public.write_audit('Changed "Reporter name visible to reported employee" from '
      || case when prev = 'shown' then 'Shown' else 'Hidden' end || ' to '
      || case when p_visibility = 'shown' then 'Shown' else 'Hidden' end);
  end if;
  return jsonb_build_object('reporterNameVisibility', p_visibility);
end
$function$;

create or replace function public.get_coc()
returns jsonb
language sql
stable security definer
set search_path = ''
as $function$
  select jsonb_build_object('version', v.version, 'sections', v.sections,
    'publishedAt', public.iso(v.published_at),
    'publishedByLabel', coalesce((select name from public.profiles where id = v.published_by), 'HR'))
  from public.coc_versions v
  where v.company_id = (select public.my_company_id()) and public.is_active_user()
  order by v.version desc limit 1
$function$;

create or replace function public.coc_draft_json()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  d public.coc_draft;
  live public.coc_versions;
begin
  select * into d from public.coc_draft where company_id = public.my_company_id();
  select * into live from public.coc_versions where company_id = public.my_company_id()
  order by version desc limit 1;
  if d.id is null then
    return jsonb_build_object('sections', coalesce(live.sections, '[]'::jsonb),
      'basedOnVersion', live.version, 'updatedAt', null, 'updatedByLabel', null,
      'dirty', false, 'source', null);
  end if;
  return jsonb_build_object('sections', d.sections, 'basedOnVersion', d.based_on_version,
    'updatedAt', public.iso(d.updated_at),
    'updatedByLabel', coalesce((select name from public.profiles where id = d.updated_by), 'HR'),
    'dirty', true, 'source', case when d.source is null then null else d.source - 'path' end);
end
$function$;

create or replace function public.coc_source_path()
returns text
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  path text;
begin
  perform public.need_coc_editor();
  select source ->> 'path' into path from public.coc_draft where company_id = public.my_company_id();
  if path is null then raise exception 'This draft was not imported from a file.'; end if;
  return path;
end
$function$;

create or replace function public.save_coc_draft(p_sections jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.need_coc_editor();
  perform public.check_coc_sections(p_sections);
  insert into public.coc_draft (id, sections, based_on_version, updated_at, updated_by)
  values (true, p_sections, (select max(version) from public.coc_versions
    where company_id = public.my_company_id()), now(), auth.uid())
  on conflict (company_id) do update
    set sections = excluded.sections, updated_at = now(), updated_by = auth.uid();
  return public.coc_draft_json();
end
$function$;

create or replace function public.save_coc_import(p_sections jsonb, p_source jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  path text := p_source ->> 'path';
begin
  perform public.need_coc_editor();
  perform public.check_coc_sections(p_sections);
  if path is null or not exists (select 1 from storage.objects o
                                 where o.bucket_id = 'coc-sources' and o.name = path
                                   and (split_part(o.name, '/', 1) = public.my_company_id()::text
                                        or (o.name like 'drafts/%' and o.owner = auth.uid()))) then
    raise exception 'The file could not be imported. Try again.';
  end if;
  insert into public.coc_draft (id, sections, based_on_version, updated_at, updated_by, source)
  values (true, p_sections, (select max(version) from public.coc_versions
    where company_id = public.my_company_id()), now(), auth.uid(),
    jsonb_build_object('fileName', left(coalesce(p_source ->> 'fileName', 'file'), 255),
      'mime', coalesce(p_source ->> 'mime', 'application/octet-stream'),
      'size', coalesce((p_source ->> 'size')::bigint, 0), 'importedAt', public.iso(now()),
      'text', left(coalesce(p_source ->> 'text', ''), 200000),
      'warnings', coalesce(p_source -> 'warnings', '[]'::jsonb), 'path', path))
  on conflict (company_id) do update
    set sections = excluded.sections, based_on_version = excluded.based_on_version,
        updated_at = now(), updated_by = auth.uid(), source = excluded.source;
  perform public.write_audit('Imported a Code of Conduct draft from "'
    || coalesce(p_source ->> 'fileName', 'file') || '"');
  return public.coc_draft_json();
end
$function$;

create or replace function public.discard_coc_draft()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform public.need_coc_editor();
  delete from public.coc_draft where company_id = public.my_company_id();
  return public.coc_draft_json();
end
$function$;

create or replace function public.publish_coc()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  d public.coc_draft;
  secs jsonb;
  v integer;
  n integer;
begin
  perform public.need_coc_editor();
  select * into d from public.coc_draft where company_id = public.my_company_id();
  if d.id is null then raise exception 'Nothing to publish. Make a change to the draft first.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', s ->> 'id',
      'number', trim(coalesce(s ->> 'number', '')), 'title', trim(coalesce(s ->> 'title', '')),
      'content', trim(coalesce(s ->> 'content', ''))) order by ord), '[]'::jsonb)
  into secs
  from jsonb_array_elements(d.sections) with ordinality as t (s, ord);
  n := jsonb_array_length(secs);
  if n = 0 then raise exception 'Add at least one section before publishing.'; end if;
  if exists (select 1 from jsonb_array_elements(secs) s
             where s ->> 'title' = '' or s ->> 'content' = '' or s ->> 'number' = '') then
    raise exception 'Every section needs a number, a title and text before publishing.';
  end if;
  v := coalesce((select max(version) from public.coc_versions
    where company_id = public.my_company_id()), 0) + 1;
  insert into public.coc_versions (version, sections, published_by) values (v, secs, auth.uid());
  delete from public.coc_draft where company_id = public.my_company_id();
  perform public.write_audit('Published Code of Conduct version ' || v || ' (' || n || ' sections)');
  perform public.write_audit('Published Code of Conduct version ' || v, true);
  return jsonb_build_object('version', v, 'sections', secs,
    'publishedAt', public.iso(now()),
    'publishedByLabel', coalesce((select name from public.profiles where id = auth.uid()), 'HR'));
end
$function$;

create or replace function public.get_terms()
returns table(version integer, sections jsonb, published_at timestamp with time zone, published_by_label text)
language sql
stable security definer
set search_path = ''
as $function$
  select t.version, t.sections, t.published_at, coalesce(p.name, 'Hear')
  from public.terms_versions t
  left join public.profiles p on p.id = t.published_by
  where t.company_id = public.default_company_id() and public.maintenance_access_allowed()
  order by t.version desc
  limit 1
$function$;

create or replace function public.accept_terms()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v integer := (select max(version) from public.terms_versions
    where company_id = public.my_company_id());
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid();
  if not found or not me.active or public.my_company_id() is null then
    raise exception 'Sign in to accept the Terms and Conditions.';
  end if;
  if me.terms_accepted_version is distinct from v then
    perform set_config('hear.terms_write', 'on', true);
    update public.profiles set terms_accepted_version = v, terms_accepted_at = now()
    where id = me.id;
    perform set_config('hear.terms_write', '', true);
    perform public.write_audit('Accepted Terms and Conditions version ' || v, true);
  end if;
end
$function$;

create or replace function public.publish_terms(p_sections jsonb)
returns table(version integer, sections jsonb, published_at timestamp with time zone, published_by_label text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  cur public.terms_versions;
  cleaned jsonb := '[]'::jsonb;
  used text[] := '{}';
  s jsonb;
  i integer;
  v_title text;
  v_body text;
  v_id text;
begin
  if not (public.is_hr() or public.is_admin()) then
    raise exception 'Only HR or the System Admin can publish the Terms and Conditions.';
  end if;
  if jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then
    raise exception 'Add at least one section.';
  end if;
  if jsonb_array_length(p_sections) > 12 then
    raise exception 'Keep the terms to 12 sections or fewer.';
  end if;

  for s, i in select e, o::integer from jsonb_array_elements(p_sections) with ordinality as x (e, o)
  loop
    v_title := trim(coalesce(s ->> 'title', ''));
    v_body := trim(coalesce(s ->> 'body', ''));
    if length(v_title) not between 3 and 150 then
      raise exception 'Each section title needs 3 to 150 characters.';
    end if;
    if length(v_body) not between 20 and 8000 then
      raise exception 'Each section needs 20 to 8,000 characters.';
    end if;
    v_id := lower(trim(coalesce(s ->> 'id', '')));
    if v_id !~ '^[a-z0-9-]{1,40}$' or v_id = any (used) then
      v_id := 'section-' || i;
    end if;
    used := used || v_id;
    cleaned := cleaned || jsonb_build_array(jsonb_build_object('id', v_id, 'title', v_title, 'body', v_body));
  end loop;

  select * into cur from public.terms_versions where company_id = public.my_company_id()
  order by terms_versions.version desc limit 1 for update;
  -- Same titles and texts: nothing new to publish.
  if not (select coalesce(jsonb_agg(jsonb_build_array(e ->> 'title', e ->> 'body')), '[]')
          from jsonb_array_elements(coalesce(cur.sections, '[]')) e)
         is distinct from
         (select coalesce(jsonb_agg(jsonb_build_array(e ->> 'title', e ->> 'body')), '[]')
          from jsonb_array_elements(cleaned) e) then
    return query select * from public.get_terms();
    return;
  end if;

  insert into public.terms_versions (version, sections, published_by)
  values (coalesce(cur.version, 0) + 1, cleaned, auth.uid());
  perform public.write_audit('Published Terms and Conditions version ' || (coalesce(cur.version, 0) + 1));
  return query select * from public.get_terms();
end
$function$;

-- ---------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------

create or replace function public.open_evidence(p_evidence uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  e public.case_evidence;
  c public.cases;
  rel text;
begin
  select * into e from public.case_evidence where id = p_evidence and company_id = public.my_company_id();
  if e.id is null then raise exception 'File not found.'; end if;
  rel := public.case_rel_or_fail(e.case_id);
  select * into c from public.cases where id = e.case_id;
  if not ((public.case_perms(c, auth.uid(), rel) ->> 'viewEvidence')::boolean
          and (rel <> 'reporter' or e.uploader_id = auth.uid())) then
    raise exception 'You do not have access to this file.';
  end if;
  return jsonb_build_object('url', e.url, 'path', e.storage_path);
end
$function$;

create or replace function public.can_upload_evidence_object(p_name text)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select public.can_upload_evidence(public.try_uuid(
    case when split_part(p_name, '/', 1) = public.my_company_id()::text
      then split_part(p_name, '/', 2) else split_part(p_name, '/', 1) end))
$function$;

create or replace function public.add_evidence_files(p_case uuid, p_files jsonb, p_with_report boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  f jsonb;
  n integer;
begin
  select * into c from public.cases where id = p_case;
  if not (public.case_perms(c, me, rel) ->> 'uploadEvidence')::boolean then
    raise exception 'Only the reporter and HR can attach evidence to an open case.';
  end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'Choose at least one file.';
  end if;
  n := jsonb_array_length(p_files);
  if n > 5 then raise exception 'Attach up to 5 files at a time.'; end if;
  for f in select * from jsonb_array_elements(p_files) loop
    if coalesce(f ->> 'path', '') not like c.company_id::text || '/' || c.id::text || '/%'
       and coalesce(f ->> 'path', '') not like c.id::text || '/%' then
      raise exception 'The file could not be attached. Try again.';
    end if;
    if not (coalesce(f ->> 'mime', '') ~ '^(image/|video/|audio/|application/pdf)') then
      raise exception '"%" is not supported. Attach images, videos, audio or PDF files.', f ->> 'name';
    end if;
    if coalesce((f ->> 'size')::bigint, 0) > 500 * 1024 * 1024 then
      raise exception '"%" is larger than 500 MB.', f ->> 'name';
    end if;
    if not exists (select 1 from storage.objects o
                   where o.bucket_id = 'evidence' and o.name = f ->> 'path') then
      raise exception 'The file could not be attached. Try again.';
    end if;
    if exists (select 1 from public.case_evidence where storage_path = f ->> 'path') then
      raise exception 'The file could not be attached. Try again.';
    end if;
    insert into public.case_evidence (case_id, file_name, mime, size, storage_path, uploader_id)
    values (c.id, left(coalesce(nullif(trim(f ->> 'name'), ''), 'file'), 255), f ->> 'mime',
            coalesce((f ->> 'size')::bigint, 0), f ->> 'path', me);
  end loop;
  -- Files attached while filing the report are part of the "Report filed" entry.
  if not coalesce(p_with_report, false) then
    perform public.touch_case(c.id);
    perform public.add_case_log(c.id,
      n || ' evidence file' || case when n > 1 then 's' else '' end || ' attached', me, 'reporter');
    if rel = 'reporter' and c.assigned_hr_id is not null then
      perform public.notify(c.assigned_hr_id, c.id, 'New evidence',
        c.code || ': the reporter attached ' || n || ' file(s).', 'statusChanges');
    end if;
  end if;
end
$function$;

-- Code of Conduct source files: <company id>/..., or a file stored before this change, which
-- only the person who uploaded it or the company whose draft uses it can open.
drop policy if exists "hr uploads coc sources" on storage.objects;
create policy "hr uploads coc sources" on storage.objects for insert to authenticated
  with check (bucket_id = 'coc-sources' and public.is_hr()
              and split_part(name, '/', 1) in (public.my_company_id()::text, 'drafts'));
drop policy if exists "hr reads coc sources" on storage.objects;
create policy "hr reads coc sources" on storage.objects for select to authenticated
  using (bucket_id = 'coc-sources' and public.is_hr() and (
    split_part(name, '/', 1) = public.my_company_id()::text
    or (name like 'drafts/%' and (
      owner = auth.uid()
      or exists (select 1 from public.coc_draft d
                 where d.company_id = public.my_company_id() and d.source ->> 'path' = name)))));

-- New versions of internal functions stay internal.
revoke execute on function public.next_user_code(public.hear_role, uuid),
  public.next_approver_number(uuid) from public, anon, authenticated;

commit;
