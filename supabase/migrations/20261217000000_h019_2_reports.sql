-- H-019.2 (slice 1): reports on Supabase.
--
-- Filing, listing, opening and deciding reports; the dashboard and
-- recent activity; the people picker, the published Code of Conduct (read
-- only) and the report options lists. Every write and every case view goes
-- through the security definer functions below, which apply the same rules as
-- the demo backend (src/lib/mock/server.ts). The case view is built here, per
-- viewer, so details a viewer may not see (the reporter's name for the
-- reported employee, the allegations, staff-only log lines) never leave the
-- database.
--
-- Also: departments no longer belong to a location (H-012.3), and there is no
-- public case tracking: reporters follow their reports under My cases, so the
-- tracking key is gone.
--
-- Every function here is "create or replace", so the file can be run again on
-- a development project that ran an earlier draft of it.

-- ---------------------------------------------------------------------------
-- Schema changes
-- ---------------------------------------------------------------------------
alter table public.departments alter column location_id drop not null;
alter table public.departments drop constraint if exists departments_location_id_name_key;

drop function if exists public.track_case(text, text);
drop function if exists public.hash_token(text);
alter table public.cases drop column if exists tracking_token_hash;

alter table public.cases
  add column if not exists terms_version integer,
  add column if not exists terms_accepted_at timestamptz;

-- ---------------------------------------------------------------------------
-- Small helpers (internal)
-- ---------------------------------------------------------------------------
create or replace function public.iso(p timestamptz) returns text
language sql immutable set search_path = '' as $$
  select to_char(p at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

create or replace function public.try_uuid(p text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return p::uuid;
exception when others then
  return null;
end
$$;

-- Random code from the same alphabet as the demo backend (no 0/O, 1/I/L).
create or replace function public.rand_code(n integer) returns text
language plpgsql volatile set search_path = '' as $$
declare
  alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea := extensions.gen_random_bytes(n);
  s text := '';
begin
  for i in 0 .. n - 1 loop
    s := s || substr(alpha, (get_byte(b, i) % length(alpha)) + 1, 1);
  end loop;
  return s;
end
$$;

create or replace function public.case_stage(p public.case_status) returns integer
language sql immutable set search_path = '' as $$
  select case p
    when 'pending_approval' then 1 when 'rejected' then 1 when 'investigation' then 2
    when 'nte_review' then 3 when 'nte_issued' then 4 when 'explanation_received' then 5
    when 'nod_review' then 5 when 'closed' then 6 end
$$;

create or replace function public.is_open_status(p public.case_status) returns boolean
language sql immutable set search_path = '' as $$
  select p in ('pending_approval', 'investigation', 'nte_review', 'nte_issued',
               'explanation_received', 'nod_review')
$$;

create or replace function public.is_involved(c public.cases, p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  select p_user = c.reporter_id or p_user = c.accused_id or p_user = any (c.involved_ids)
$$;

-- A person as the screens show them; null when the profile is gone.
create or replace function public.person_ref(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'userCode', p.user_code, 'name', p.name, 'role', p.role,
    'department', d.name, 'position', p.position,
    'isApprover', p.role <> 'admin' and p.approver_tagged,
    'approverNumber', p.approver_number)
  from public.profiles p
  left join public.departments d on d.id = p.department_id
  where p.id = p_id
$$;

-- In-app notification, if the person is active and wants this kind.
create or replace function public.notify(p_user uuid, p_case uuid, p_title text, p_body text, p_pref text)
returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, case_id, title, body)
  select p.id, p_case, p_title, p_body from public.profiles p
  where p.id = p_user and p.active and coalesce((p.notification_prefs ->> p_pref)::boolean, true)
$$;

create or replace function public.add_case_log(p_case uuid, p_action text, p_actor uuid,
  p_audience public.log_audience, p_public_label text default null)
returns void
language sql security definer set search_path = '' as $$
  insert into public.case_log (case_id, action, actor_id, audience, public_label)
  values (p_case, p_action, p_actor, p_audience, p_public_label)
$$;

create or replace function public.touch_case(p_case uuid) returns void
language sql security definer set search_path = '' as $$
  update public.cases set updated_at = now(), version = version + 1 where id = p_case
$$;

create or replace function public.notice_issued(p public.case_status) returns boolean
language sql immutable set search_path = '' as $$
  select public.case_stage(p) >= 4 and p <> 'rejected'
$$;

create or replace function public.awaiting_approver(p public.case_status) returns boolean
language sql immutable set search_path = '' as $$
  select p in ('pending_approval', 'nte_review', 'nod_review')
$$;

create or replace function public.case_category(c public.cases) returns text
language sql stable security definer set search_path = '' as $$
  select case when c.category_id is null then coalesce(nullif(c.category_other, ''), 'Other')
    else coalesce((select name from public.categories where id = c.category_id), 'Unknown') end
$$;

create or replace function public.case_subcategory(c public.cases) returns text
language sql immutable set search_path = '' as $$
  select case when c.subcategory = 'Other' then coalesce(nullif(c.subcategory_other, ''), 'Other')
    else c.subcategory end
$$;

create or replace function public.case_department(c public.cases) returns text
language sql stable security definer set search_path = '' as $$
  select case when c.department_id is null then coalesce(nullif(c.department_other, ''), 'Other')
    else coalesce((select name from public.departments where id = c.department_id), 'Unknown') end
$$;

-- ---------------------------------------------------------------------------
-- Who someone is to a case, what they may do, and how others are named
-- ---------------------------------------------------------------------------
create or replace function public.case_relation(c public.cases, p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.profiles;
begin
  select * into p from public.profiles where id = p_user;
  if p.id is null or not p.active then return null; end if;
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
$$;

create or replace function public.case_perms(c public.cases, p_user uuid, rel text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  closed boolean := c.status in ('closed', 'rejected');
  mine_to_approve boolean := rel in ('approver', 'hr') and public.is_eligible_approver(c.id, p_user);
  past_due boolean := c.nte_due_at is not null and now() > c.nte_due_at;
  participant boolean := exists (select 1 from public.case_participants cp
                                 where cp.case_id = c.id and cp.user_id = p_user);
  explained boolean := exists (select 1 from public.case_documents d where d.case_id = c.id
                               and d.kind = 'explanation' and d.status = 'submitted');
begin
  return jsonb_build_object(
    'viewReporter', rel <> 'accused' or c.reporter_name_visibility = 'shown',
    'viewEvidence', rel in ('hr', 'approver', 'reporter'),
    'uploadEvidence', rel in ('reporter', 'hr') and not closed,
    'viewPrivateChat', rel in ('reporter', 'hr'),
    'viewGroupChat', rel in ('hr', 'approver') or participant,
    'postGroupChat', (rel = 'hr' or participant) and not closed,
    'manageParticipants', rel = 'hr' and not closed,
    'decideReport', mine_to_approve and c.status = 'pending_approval',
    'draftNte', rel = 'hr' and c.status = 'investigation',
    'decideDocument', mine_to_approve and c.status in ('nte_review', 'nod_review'),
    'submitExplanation', rel = 'accused' and c.status = 'nte_issued' and not explained,
    'proceedWithoutExplanation', rel = 'hr' and c.status = 'nte_issued' and past_due,
    'draftNod', rel = 'hr' and c.status = 'explanation_received',
    'useAssistant', rel in ('hr', 'approver', 'accused'));
end
$$;

create or replace function public.case_needs_action(c public.cases, p_user uuid, perms jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select (perms ->> 'decideReport')::boolean or (perms ->> 'decideDocument')::boolean
    or (perms ->> 'submitExplanation')::boolean or (perms ->> 'proceedWithoutExplanation')::boolean
    or (((perms ->> 'draftNte')::boolean or (perms ->> 'draftNod')::boolean)
        and (c.assigned_hr_id = p_user or c.assigned_hr_id is null))
$$;

create or replace function public.actor_label(c public.cases, p_actor uuid, p_viewer uuid, rel text)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_actor is null then 'Hear'
    when p_actor = p_viewer then 'You'
    when rel = 'accused' and p_actor = c.reporter_id and c.reporter_name_visibility = 'hidden'
      then 'Confidential reporter'
    else coalesce((select name from public.profiles where id = p_actor), 'Former user') end
$$;

create or replace function public.audience_ok(a public.log_audience, rel text) returns boolean
language sql immutable set search_path = '' as $$
  select a = 'all' or rel in ('hr', 'approver')
    or (a = 'reporter' and rel = 'reporter') or (a = 'accused' and rel = 'accused')
$$;

create or replace function public.case_summary_json(c public.cases, p_user uuid, rel text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'code', c.code, 'status', c.status,
    'category', public.case_category(c), 'subcategory', public.case_subcategory(c),
    'severity', c.severity, 'department', public.case_department(c),
    'accusedName', (select name from public.profiles where id = c.accused_id),
    'relation', rel,
    'incidentDate', to_char(c.incident_date_from, 'YYYY-MM-DD'),
    'createdAt', public.iso(c.created_at), 'updatedAt', public.iso(c.updated_at),
    'nteDueAt', public.iso(c.nte_due_at),
    'needsMyAction', public.case_needs_action(c, p_user, public.case_perms(c, p_user, rel)))
$$;

create or replace function public.case_view_json(c public.cases, p_user uuid, rel text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p jsonb := public.case_perms(c, p_user, rel);
  staff_or_reporter boolean := rel in ('hr', 'approver', 'reporter');
  hidden boolean := c.reporter_name_visibility = 'hidden';
  reporter jsonb := public.person_ref(c.reporter_id);
  people jsonb;
  participants jsonb;
  documents jsonb;
  log jsonb;
begin
  if staff_or_reporter then
    people := case when jsonb_array_length(c.people) > 0 then c.people else coalesce((
      select jsonb_agg(jsonb_build_object('employeeId', x, 'name', public.person_ref(x) ->> 'name',
        'role', 'other', 'roleOther', 'Person involved'))
      from unnest(c.involved_ids) x), '[]'::jsonb) end;
  else
    people := '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(
    case
      when cp.user_id = c.reporter_id and rel = 'accused' and hidden then
        public.person_ref(cp.user_id) || jsonb_build_object('name', 'Confidential reporter',
          'userCode', '—', 'department', null, 'position', '')
      when cp.user_id = c.reporter_id and rel <> 'hr' and cp.user_id <> p_user then
        public.person_ref(cp.user_id) || jsonb_build_object('userCode', '—',
          'department', null, 'position', '')
      else public.person_ref(cp.user_id) end
    order by cp.added_at), '[]'::jsonb)
  into participants
  from public.case_participants cp where cp.case_id = c.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'caseId', d.case_id, 'kind', d.kind, 'version', d.version, 'status', d.status,
      'fields', case when rel = 'accused' then d.fields - 'resolutionSummary' else d.fields end,
      'authorLabel', public.actor_label(c, d.author_id, p_user, rel),
      'createdAt', public.iso(d.created_at), 'signature', d.signature, 'aiAssisted', d.ai_assisted,
      'approval', case when d.approval is null then null else jsonb_build_object(
        'byLabel', public.actor_label(c, public.try_uuid(d.approval ->> 'byId'), p_user, rel),
        'byName', coalesce((select name from public.profiles
                            where id = public.try_uuid(d.approval ->> 'byId')), 'Former user'),
        'byPosition', coalesce((select position from public.profiles
                                where id = public.try_uuid(d.approval ->> 'byId')), ''),
        'at', d.approval -> 'at', 'decision', d.approval -> 'decision',
        'remarks', coalesce(d.approval -> 'remarks', '""'::jsonb),
        'signature', d.approval -> 'signature') end)
    order by d.created_at), '[]'::jsonb)
  into documents
  from public.case_documents d
  where d.case_id = c.id and (
    rel = 'hr'
    or (rel = 'approver' and d.status <> 'draft')
    or (rel = 'accused' and ((d.kind <> 'explanation' and d.status = 'approved')
                             or (d.kind = 'explanation' and d.author_id = p_user))));

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'caseId', c.id, 'caseCode', c.code, 'at', public.iso(l.at), 'action', l.action,
      'actorLabel', public.actor_label(c, l.actor_id, p_user, rel))
    order by l.at desc), '[]'::jsonb)
  into log
  from public.case_log l where l.case_id = c.id and public.audience_ok(l.audience, rel);

  return public.case_summary_json(c, p_user, rel) || jsonb_build_object(
    'reporter', case when (p ->> 'viewReporter')::boolean
      then jsonb_build_object('id', reporter -> 'id', 'name', reporter -> 'name') end,
    'reporterNameVisibility', c.reporter_name_visibility,
    'accused', public.person_ref(c.accused_id),
    'involved', case when staff_or_reporter then coalesce((
      select jsonb_agg(public.person_ref(x)) from unnest(c.involved_ids) x), '[]'::jsonb)
      else '[]'::jsonb end,
    'people', people,
    'approver', public.person_ref(c.approver_id),
    'noApproverAvailable', rel in ('hr', 'approver') and public.awaiting_approver(c.status)
      and not exists (select 1 from public.eligible_approver_ids(c.id)),
    'assignedHr', public.person_ref(c.assigned_hr_id),
    'description', case when staff_or_reporter then c.description end,
    'source', case
      when c.source_id is null then
        case when staff_or_reporter and c.source_other <> '' then 'Other: ' || c.source_other
          else 'Other' end
      else coalesce((select name from public.sources where id = c.source_id), '—') end,
    'location', case when c.location_id is null then 'I can''t remember'
      else coalesce((select name from public.locations where id = c.location_id), '—') end,
    'incidentDateTo', to_char(c.incident_date_to, 'YYYY-MM-DD'),
    'explanationLapsed', c.explanation_lapsed,
    'resolutionSummary', case when rel in ('accused', 'participant') then null
      else c.resolution_summary end,
    'policy', case when staff_or_reporter then c.policy end,
    'participants', participants,
    'permissions', p,
    'documents', documents,
    'log', log,
    'version', c.version);
end
$$;

-- HR officer with the fewest open cases who is not part of the report.
create or replace function public.pick_hr(p_reporter uuid, p_accused uuid, p_involved uuid[]) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
  where p.role = 'hr' and p.active
    and p.id <> p_reporter and p.id <> p_accused and not (p.id = any (p_involved))
  order by (select count(*) from public.cases c
            where c.assigned_hr_id = p.id and public.is_open_status(c.status)),
           p.user_code
  limit 1
$$;

-- Sends an approval request to every eligible approver, or tells HR there is nobody (H-021).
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
      'approvals');
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- People, Code of Conduct and report options
-- ---------------------------------------------------------------------------
create or replace function public.list_people() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.person_ref(p.id) order by p.name), '[]'::jsonb)
  from public.profiles p
  where public.is_active_user() and p.active and p.id <> auth.uid()
$$;

create or replace function public.get_coc() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('version', v.version, 'sections', v.sections,
    'publishedAt', public.iso(v.published_at),
    'publishedByLabel', coalesce((select name from public.profiles where id = v.published_by), 'HR'))
  from public.coc_versions v
  where public.is_active_user()
  order by v.version desc limit 1
$$;

create or replace function public.ref_label(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'categories' then 'category' when 'departments' then 'department'
    when 'locations' then 'location' when 'sources' then 'source of knowledge'
    when 'positions' then 'position' end
$$;

create or replace function public.need_ref_access(p_kind text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.hear_role := public.my_role();
begin
  if not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  if p_kind not in ('categories', 'departments', 'locations', 'sources', 'positions') then
    raise exception 'Item not found.';
  end if;
  if p_kind in ('locations', 'departments') then
    if r <> 'hr' then raise exception 'Only HR can manage locations and departments.'; end if;
  elsif not (r = 'admin' or (r = 'hr' and p_kind = 'positions')) then
    raise exception 'Only the System Admin can change report options.';
  end if;
end
$$;

create or replace function public.save_ref_item(p_kind text, p_id uuid, p_name text,
  p_subcategories text[] default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  label text := public.ref_label(p_kind);
  place boolean := p_kind in ('locations', 'departments');
  nm text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  subs text[];
  old_name text;
  same_name text;
  same_active boolean;
begin
  perform public.need_ref_access(p_kind);
  if length(nm) = 0 then
    raise exception '%', case when place then 'Enter a ' || label || ' name.' else 'Enter a name.' end;
  end if;
  if not place and length(nm) < 2 then raise exception 'Enter a name.'; end if;
  if length(nm) > 120 then raise exception 'Keep the name under 120 characters.'; end if;
  if p_id is not null then
    execute format('select name from public.%I where id = $1', p_kind) into old_name using p_id;
    if old_name is null then raise exception 'Item not found.'; end if;
  end if;
  execute format('select name, active from public.%I where lower(name) = lower($1) and id is distinct from $2 limit 1',
                 p_kind) into same_name, same_active using nm, p_id;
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
      update public.categories set name = nm, subcategories = subs where id = p_id;
    else
      execute format('update public.%I set name = $1 where id = $2', p_kind) using nm, p_id;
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
$$;

create or replace function public.set_ref_active(p_kind text, p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  nm text;
begin
  perform public.need_ref_access(p_kind);
  -- Turn off, never delete: old cases keep their labels.
  execute format('update public.%I set active = $1 where id = $2 returning name', p_kind)
    into nm using p_active, p_id;
  if nm is null then raise exception 'Item not found.'; end if;
  perform public.write_audit(format('%s %s "%s"',
    case when p_active then 'Reactivated' else 'Deactivated' end, public.ref_label(p_kind), nm));
end
$$;

-- ---------------------------------------------------------------------------
-- Filing a report
-- ---------------------------------------------------------------------------
create or replace function public.submit_report(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
  where id = public.try_uuid(p ->> 'accusedId') and active;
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
        where id = public.try_uuid(person ->> 'employeeId') and active and role <> 'admin';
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
               where not exists (select 1 from public.profiles where id = x and active)) then
      raise exception 'One of the persons involved is not a valid account.';
    end if;
  end if;

  if p ->> 'categoryId' = 'other' then
    if length(trim(coalesce(p ->> 'categoryOther', ''))) < 3 then
      raise exception 'Describe the category in the "Other" field.';
    end if;
    sub := 'Other';
  else
    select * into cat from public.categories where id = public.try_uuid(p ->> 'categoryId') and active;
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
    select id into src_id from public.sources where id = public.try_uuid(p ->> 'sourceId') and active;
    if src_id is null then raise exception 'Tell us how you know about this.'; end if;
  end if;

  if coalesce(p ->> 'locationId', '') <> 'unknown' then
    select id into loc_id from public.locations where id = public.try_uuid(p ->> 'locationId') and active;
    if loc_id is null then raise exception 'Choose where it happened.'; end if;
  end if;

  if p ->> 'departmentId' = 'other' then
    if length(trim(coalesce(p ->> 'departmentOther', ''))) < 2 then
      raise exception 'Enter the department name.';
    end if;
  else
    select id into dep_id from public.departments where id = public.try_uuid(p ->> 'departmentId') and active;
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
    select * into coc from public.coc_versions order by version desc limit 1;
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

  select max(version) into terms from public.terms_versions;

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
    coalesce((select reporter_name_visibility from public.company_settings limit 1), 'hidden'),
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
    from public.profiles a where a.role = 'admin';
  end if;
  perform public.request_approval(c.id, 'New report to review',
    c.code || ' (' || cat_label || ') is waiting for an approver''s decision.');

  -- The reporter's screen sends the reported employee a notice email (H-016).
  return jsonb_build_object('id', c.id, 'code', c.code,
    'reported', jsonb_build_object('name', accused.name, 'email', accused.email));
end
$$;

-- ---------------------------------------------------------------------------
-- Reading cases
-- ---------------------------------------------------------------------------
create or replace function public.list_cases() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.case_summary_json(c, auth.uid(), x.rel)
    || jsonb_build_object('categoryId', coalesce(c.category_id::text, 'other'),
                          'departmentId', coalesce(c.department_id::text, 'other'))
    -- The reported employee sees a case only as a notice to them.
    || case when x.rel = 'accused' then jsonb_build_object('accusedName', null) else '{}'::jsonb end
    order by c.updated_at desc), '[]'::jsonb)
  from public.cases c
  cross join lateral (select public.case_relation(c, auth.uid()) rel) x
  where x.rel is not null
$$;

create or replace function public.get_case(p_case uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.cases;
  rel text;
begin
  select * into c from public.cases where id = p_case;
  if c.id is not null then rel := public.case_relation(c, auth.uid()); end if;
  -- Same message for "missing" and "forbidden" so a case id alone reveals nothing.
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  return public.case_view_json(c, auth.uid(), rel);
end
$$;

-- ---------------------------------------------------------------------------
-- Deciding a report: any eligible approver, the first decision counts (H-021)
-- ---------------------------------------------------------------------------
create or replace function public.decide_report(p_case uuid, p_approve boolean, p_remarks text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.cases;
  rel text;
  remarks text := trim(coalesce(p_remarks, ''));
  by_name text;
begin
  select * into c from public.cases where id = p_case for update;
  if c.id is not null then rel := public.case_relation(c, me); end if;
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  if c.status <> 'pending_approval' then
    select name into by_name from public.profiles where id = c.approver_id;
    if by_name is not null then
      raise exception 'This report was already decided by %. Refresh to see the latest status.', by_name;
    end if;
    raise exception 'This report was already %. Refresh to see the latest status.',
      case when c.status = 'rejected' then 'rejected' else 'approved' end;
  end if;
  if not (public.case_perms(c, me, rel) ->> 'decideReport')::boolean then
    raise exception 'Only an approver who is not part of this report can decide on it.';
  end if;
  if not p_approve and length(remarks) < 10 then
    raise exception 'Give a reason for rejecting (at least 10 characters) so the reporter knows what to do next.';
  end if;

  update public.cases set
    status = case when p_approve then 'investigation'::public.case_status else 'rejected' end,
    approver_id = me,
    closed_at = case when p_approve then closed_at else now() end,
    updated_at = now(), version = version + 1
  where id = c.id;

  perform public.add_case_log(c.id,
    case when p_approve then 'Report approved for investigation' else 'Report rejected: ' || remarks end,
    me, 'reporter',
    case when p_approve then 'Reviewed and accepted' else 'Reviewed and not accepted' end);
  if p_approve and remarks <> '' then
    perform public.add_case_log(c.id, 'Approver remarks: ' || remarks, me, 'staff');
  end if;
  perform public.notify(c.reporter_id, c.id,
    case when p_approve then 'Your report was accepted' else 'Your report was not accepted' end,
    case when p_approve then c.code || ' is now under investigation.' else c.code || ': ' || remarks end,
    'statusChanges');
  if p_approve and c.assigned_hr_id is not null then
    perform public.notify(c.assigned_hr_id, c.id, 'Report approved',
      c.code || ' is ready for investigation.', 'approvals');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Dashboard and recent activity
-- ---------------------------------------------------------------------------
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
    jsonb_build_object('label', 'Overdue explanations', 'value', n_overdue)) || approver_items);
end
$$;

create or replace function public.get_recent_activity() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(e order by at desc), '[]'::jsonb) from (
    select jsonb_build_object('id', l.id, 'caseId', c.id, 'caseCode', c.code,
      'at', public.iso(l.at), 'action', l.action,
      'actorLabel', public.actor_label(c, l.actor_id, auth.uid(), x.rel)) e, l.at
    from public.cases c
    cross join lateral (select public.case_relation(c, auth.uid()) rel) x
    join public.case_log l on l.case_id = c.id
    where x.rel is not null and public.audience_ok(l.audience, x.rel)
    order by l.at desc
    limit 200) q
$$;

-- ---------------------------------------------------------------------------
-- Grants: callable functions for signed-in users only; every helper stays internal.
-- ---------------------------------------------------------------------------
revoke execute on function
  public.iso(timestamptz), public.try_uuid(text), public.rand_code(integer),
  public.case_stage(public.case_status), public.is_open_status(public.case_status),
  public.is_involved(public.cases, uuid), public.person_ref(uuid),
  public.notify(uuid, uuid, text, text, text),
  public.add_case_log(uuid, text, uuid, public.log_audience, text), public.touch_case(uuid),
  public.notice_issued(public.case_status), public.awaiting_approver(public.case_status),
  public.case_category(public.cases), public.case_subcategory(public.cases),
  public.case_department(public.cases), public.case_relation(public.cases, uuid),
  public.case_perms(public.cases, uuid, text), public.case_needs_action(public.cases, uuid, jsonb),
  public.actor_label(public.cases, uuid, uuid, text), public.audience_ok(public.log_audience, text),
  public.case_summary_json(public.cases, uuid, text), public.case_view_json(public.cases, uuid, text),
  public.pick_hr(uuid, uuid, uuid[]), public.request_approval(uuid, text, text),
  public.ref_label(text), public.need_ref_access(text),
  public.list_people(), public.get_coc(), public.save_ref_item(text, uuid, text, text[]),
  public.set_ref_active(text, uuid, boolean), public.submit_report(jsonb), public.list_cases(),
  public.get_case(uuid), public.decide_report(uuid, boolean, text),
  public.get_dashboard(), public.get_recent_activity()
  from public, anon, authenticated;

grant execute on function
  public.list_people(), public.get_coc(), public.save_ref_item(text, uuid, text, text[]),
  public.set_ref_active(text, uuid, boolean), public.submit_report(jsonb), public.list_cases(),
  public.get_case(uuid), public.decide_report(uuid, boolean, text),
  public.get_dashboard(), public.get_recent_activity()
  to authenticated;
