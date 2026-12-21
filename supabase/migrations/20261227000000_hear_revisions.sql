-- Hear revisions (meeting videos, Hear_Revisions.pdf and the review meetings).
--
--   * Report form: "I don't remember" for the date (#21), no department needed when the
--     location is "I can't remember" (#3), and the reporter's eSignature is required (#28).
--   * A report with no approver free of conflict is approved automatically (#27).
--   * The reported employee reads the description; the reporter's name stays as set (#31).
--   * One case chat for everyone in the case, reporter and reported employee included (#29);
--     the private reporter–HR chat stays. Messages carry the sender's part in the case (#13)
--     and may carry a picture or file (#17).
--   * New companies get a starter category list when there is nothing to copy (#2).
--   * FSudo's System Admin adds companies by inviting their HR officer and sees them all (#22–26).
--
-- Runs as one transaction: if any step fails, nothing changes.
-- Runs after 20261226000000_h028_4_company_setup.sql.

begin;

alter table public.cases add column if not exists incident_date_unknown boolean not null default false;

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
  date_unknown boolean := coalesce((p ->> 'incidentDateUnknown')::boolean, false);
begin
  if me is null or not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  if r = 'admin' then
    raise exception 'System Admin accounts cannot file reports. Use a personal account.';
  end if;
  -- Every report carries the reporter's eSignature (Hear revisions #28).
  if not exists (select 1 from public.profile_signatures where user_id = me) then
    raise exception 'Add your eSignature in your Profile before filing a report.';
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

  if coalesce(p ->> 'departmentId', '') = '' and loc_id is null then
    null; -- A reporter who can't remember where it happened may not know the department either.
  elsif p ->> 'departmentId' = 'other' then
    if length(trim(coalesce(p ->> 'departmentOther', ''))) < 2 then
      raise exception 'Enter the department name.';
    end if;
  else
    select id into dep_id from public.departments where id = public.try_uuid(p ->> 'departmentId') and company_id = co and active;
    if dep_id is null then raise exception 'Choose a department.'; end if;
  end if;

  if date_unknown then
    -- "I don't remember": the report keeps the filing date, marked as not remembered.
    date_from := today;
  else
  if coalesce(p ->> 'incidentDateFrom', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Enter the incident date, or tick "I don''t remember".';
  end if;
  date_from := (p ->> 'incidentDateFrom')::date;
  if date_from > today then raise exception 'The incident date cannot be in the future.'; end if;
  if coalesce(p ->> 'incidentDateTo', '') <> '' then
    date_to := (p ->> 'incidentDateTo')::date;
    if date_to > today then raise exception 'The end date cannot be in the future.'; end if;
    if date_to < date_from then raise exception 'The end date must be on or after the start date.'; end if;
  end if;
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
    status, reporter_name_visibility, policy, terms_version, terms_accepted_at, incident_date_unknown)
  values (
    new_code, me, accused.id, involved, coalesce(v_people, '[]'),
    cat_id, trim(coalesce(p ->> 'categoryOther', '')), sub,
    trim(coalesce(p ->> 'subcategoryOther', '')), (p ->> 'severity')::public.severity,
    src_id, case when src_id is null then trim(coalesce(p ->> 'sourceOther', '')) else '' end,
    date_from, date_to, loc_id, dep_id, trim(coalesce(p ->> 'departmentOther', '')), descr,
    null, hr, 'pending_approval',
    coalesce((select reporter_name_visibility from public.company_settings where company_id = co), 'hidden'),
    v_policy, terms, now(), date_unknown)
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
  if exists (select 1 from public.eligible_approver_ids(c.id)) then
    perform public.request_approval(c.id, 'New report to review',
      c.code || ' (' || cat_label || ') is waiting for an approver''s decision.');
  else
    -- No approver without a conflict (e.g. the only other approver is the one reported):
    -- the report goes straight to investigation, and HR is told why (Hear revisions #27).
    update public.cases set status = 'investigation' where id = c.id;
    perform public.add_case_log(c.id,
      'Approved automatically: no approver without a conflict was available', null, 'staff',
      'Reviewed and accepted');
    perform public.notify(c.reporter_id, c.id, 'Your report was accepted',
      c.code || ' is now under investigation.', 'statusChanges');
    perform public.notify(x.id, c.id, 'Report approved automatically',
      c.code || ' had no approver without a conflict, so it went straight to investigation.', null)
    from public.profiles x
    where x.company_id = co and x.role = 'hr' and x.active and not public.is_involved(c, x.id);
  end if;

  -- The reporter's screen sends the reported employee a notice email (H-016).
  return jsonb_build_object('id', c.id, 'code', c.code,
    'reported', jsonb_build_object('name', accused.name, 'email', accused.email));
end
$function$;

create or replace function public.case_summary_json(c public.cases, p_user uuid, rel text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'code', c.code, 'status', c.status,
    'category', public.case_category(c), 'subcategory', public.case_subcategory(c),
    'severity', c.severity, 'department', public.case_department(c),
    'accusedName', (select name from public.profiles where id = c.accused_id),
    'relation', rel,
    'incidentDate', to_char(c.incident_date_from, 'YYYY-MM-DD'),
    'incidentDateUnknown', c.incident_date_unknown,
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
    -- The reported employee reads what was reported; the reporter's name stays as set (revisions #31).
    'description', case when staff_or_reporter or rel = 'accused' then c.description end,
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
    'viewGroupChat', rel in ('hr', 'approver', 'reporter', 'accused') or participant,
    'postGroupChat', (rel in ('hr', 'reporter', 'accused') or participant) and not closed,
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


-- ---------------------------------------------------------------------------
-- Case chat: files and pictures (revisions #17), and who is speaking (#13).
-- Files go in the private "chat-files" bucket under <case id>/<channel>/...
-- ---------------------------------------------------------------------------
alter table public.case_messages add column if not exists attachment jsonb;
alter table public.case_messages drop constraint if exists case_messages_body_check;
alter table public.case_messages add constraint case_messages_body_check
  check (length(body) <= 4000 and (length(trim(body)) >= 1 or attachment is not null));

insert into storage.buckets (id, name, public) values ('chat-files', 'chat-files', false)
on conflict (id) do nothing;


-- May this person put a file in, or open a file from, this chat folder?
create or replace function public.can_use_chat_object(p_name text, p_post boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_case uuid := public.try_uuid(split_part(p_name, '/', 1));
  v_channel text := split_part(p_name, '/', 2);
begin
  if v_case is null or v_channel not in ('group', 'private') then return false; end if;
  if v_channel = 'private' then
    return public.case_can(v_case, 'viewPrivateChat')
      and (not p_post or exists (select 1 from public.cases c where c.id = v_case
                                 and c.status not in ('closed', 'rejected')));
  end if;
  return public.case_can(v_case, case when p_post then 'postGroupChat' else 'viewGroupChat' end);
end
$$;

drop policy if exists "read messages" on public.case_messages;
create policy "read messages" on public.case_messages for select to authenticated
  using (public.can_use_chat_object(case_id::text || '/' || channel::text || '/', false));

drop policy if exists "upload chat files" on storage.objects;
create policy "upload chat files" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-files' and public.can_use_chat_object(name, true));
drop policy if exists "open chat files" on storage.objects;
create policy "open chat files" on storage.objects for select to authenticated
  using (bucket_id = 'chat-files' and public.can_use_chat_object(name, false));

-- The sender's part in the case, shown beside their name.
create or replace function public.chat_sender_role(c public.cases, p_sender uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_sender is null then null
    when p_sender = c.reporter_id then 'Reporter'
    when p_sender = c.accused_id then 'Reported employee'
    when (select role from public.profiles where id = p_sender) = 'hr' then 'HR'
    when p_sender = c.approver_id or public.is_eligible_approver(c.id, p_sender) then 'Approver'
    else 'Participant' end
$$;

create or replace function public.list_messages(p_case uuid, p_channel text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  p jsonb;
begin
  select * into c from public.cases where id = p_case;
  p := public.case_perms(c, me, rel);
  if p_channel not in ('group', 'private')
     or not (p ->> case p_channel when 'group' then 'viewGroupChat' else 'viewPrivateChat' end)::boolean
  then
    raise exception 'You are not part of this conversation.';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', m.id, 'caseId', m.case_id, 'channel', m.channel, 'body', m.body,
      'createdAt', public.iso(m.created_at), 'mine', m.sender_id = me,
      'senderLabel', public.actor_label(c, m.sender_id, me, rel),
      'senderRole', public.chat_sender_role(c, m.sender_id),
      'attachment', m.attachment)
    order by m.created_at, m.id)
    from public.case_messages m
    where m.case_id = c.id and m.channel = p_channel::public.chat_channel), '[]'::jsonb);
end
$$;

drop function if exists public.send_message(uuid, text, text);
create or replace function public.send_message(p_case uuid, p_channel text, p_body text,
  p_attachment jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  p jsonb;
  body text := trim(coalesce(p_body, ''));
  sender public.profiles;
  r uuid;
  att jsonb := null;
begin
  select * into c from public.cases where id = p_case;
  select * into sender from public.profiles where id = me;
  p := public.case_perms(c, me, rel);
  if c.status in ('closed', 'rejected') then
    raise exception 'This case is closed. The conversation is kept for the record.';
  end if;
  if p_channel not in ('group', 'private')
     or not (p ->> case p_channel when 'group' then 'postGroupChat' else 'viewPrivateChat' end)::boolean
  then
    raise exception 'You cannot post in this conversation.';
  end if;
  if p_attachment is not null and jsonb_typeof(p_attachment) = 'object' then
    if coalesce(p_attachment ->> 'path', '') not like c.id::text || '/' || p_channel || '/%'
       or not exists (select 1 from storage.objects o
                      where o.bucket_id = 'chat-files' and o.name = p_attachment ->> 'path')
       or exists (select 1 from public.case_messages x where x.attachment ->> 'path' = p_attachment ->> 'path')
    then
      raise exception 'The file could not be sent. Try again.';
    end if;
    if not (coalesce(p_attachment ->> 'mime', '') ~ '^(image/|video/|audio/|application/pdf)') then
      raise exception 'Send pictures, videos, audio or PDF files.';
    end if;
    if coalesce((p_attachment ->> 'size')::bigint, 0) > 50 * 1024 * 1024 then
      raise exception 'Files sent in the chat must be 50 MB or smaller.';
    end if;
    att := jsonb_build_object('path', p_attachment ->> 'path',
      'name', left(coalesce(nullif(trim(p_attachment ->> 'name'), ''), 'file'), 255),
      'mime', p_attachment ->> 'mime', 'size', coalesce((p_attachment ->> 'size')::bigint, 0));
  end if;
  if (length(body) < 1 and att is null) or length(body) > 2000 then
    raise exception 'Messages must be between 1 and 2,000 characters.';
  end if;
  insert into public.case_messages (case_id, channel, sender_id, body, attachment)
  values (c.id, p_channel::public.chat_channel, me, body, att);

  for r in
    select distinct x from unnest(
      case when p_channel = 'private' then
        array[case when rel = 'reporter' then c.assigned_hr_id else c.reporter_id end]
      else array[c.assigned_hr_id, c.reporter_id,
                 case when public.notice_issued(c.status) then c.accused_id end]
           || coalesce((select array_agg(cp.user_id) from public.case_participants cp
                        where cp.case_id = c.id), '{}'::uuid[]) end) x
    where x is not null and x <> me
  loop
    perform public.notify(r, c.id,
      case when p_channel = 'private' then 'New private message' else 'New message in case chat' end,
      c.code || ': ' || case when me = c.reporter_id and r = c.accused_id
                               and c.reporter_name_visibility = 'hidden'
                             then 'Confidential reporter' else sender.name end || ' sent a message.',
      'messages');
  end loop;
  perform public.touch_case(c.id);
  perform public.write_audit(case when p_channel = 'private' then 'Sent a private message'
                                  else 'Sent a message in case chat' end, true);
end
$$;

-- ---------------------------------------------------------------------------
-- Categories for a new company (revisions #2): copied from the first company as before, or a
-- starter list when it has none, so "Other" is never the only choice.
-- ---------------------------------------------------------------------------
create or replace function public.seed_company_lists(co uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  src uuid := public.first_company_id();
begin
  if not exists (select 1 from public.terms_versions where company_id = co) then
    insert into public.terms_versions (company_id, version, sections)
    select co, 1, t.sections from public.terms_versions t
    where t.company_id = src and src <> co order by t.version desc limit 1;
  end if;
  if not exists (select 1 from public.categories where company_id = co) then
    insert into public.categories (company_id, name, subcategories)
    select co, c.name, c.subcategories from public.categories c
    where c.company_id = src and src <> co and c.active;
    if not found then
      insert into public.categories (company_id, name, subcategories) values
        (co, 'Harassment', array['Verbal', 'Physical', 'Sexual', 'Online']),
        (co, 'Bullying', array['Verbal', 'Exclusion', 'Intimidation']),
        (co, 'Discrimination', array['Gender', 'Age', 'Religion', 'Disability']),
        (co, 'Fraud or theft', array['Cash', 'Company property', 'Falsified records']),
        (co, 'Attendance', array['Tardiness', 'Absence without leave', 'Leaving early']),
        (co, 'Safety', array['Unsafe act', 'Unsafe condition', 'Substance use']),
        (co, 'Misconduct', array['Insubordination', 'Conflict of interest', 'Confidentiality breach']);
    end if;
  end if;
  if not exists (select 1 from public.sources where company_id = co) then
    insert into public.sources (company_id, name)
    select co, s.name from public.sources s where s.company_id = src and src <> co and s.active;
    if not found then
      insert into public.sources (company_id, name) values
        (co, 'I saw it happen'), (co, 'It happened to me'), (co, 'Someone told me');
    end if;
  end if;
  if not exists (select 1 from public.positions where company_id = co) then
    insert into public.positions (company_id, name)
    select co, p.name from public.positions p where p.company_id = src and src <> co and p.active;
  end if;
end
$$;

create or replace function public.setup_company(p_name text, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  co uuid;
begin
  insert into public.companies (name, code) values (trim(p_name), upper(trim(p_code)))
  returning id into co;
  insert into public.company_settings (company_id) values (co);
  perform public.seed_company_lists(co);
  insert into public.audit_log (company_id, action) values (co, 'Company created');
  return co;
end
$$;

-- Companies that already have only "Other": give them the starter list.
do $$
declare co uuid;
begin
  for co in select c.id from public.companies c
            where not exists (select 1 from public.categories x where x.company_id = c.id) loop
    perform public.seed_company_lists(co);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Companies (revisions #22–26): FSudo's System Admin (the first company's) adds a company by
-- inviting its HR officer. The company counts as active once that HR officer signs in and
-- chooses a password; the HR officer then invites the company's own people.
-- ---------------------------------------------------------------------------
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() = 'admin' and public.my_company_id() = public.first_company_id()
$$;

-- Companies are added in the SQL Editor, or by FSudo's System Admin through create_company().
create or replace function public.guard_single_company() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and coalesce(current_setting('hear.adding_company', true), '') <> 'on' then
    raise exception 'Companies are added by the FSudo team.';
  end if;
  return new;
end
$$;
revoke execute on function public.guard_single_company() from public, anon, authenticated;

-- A record may be stamped with a company other than the signer's only inside create_company().
create or replace function public.guard_company_id() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if tg_op = 'UPDATE' then
    if new.company_id is distinct from old.company_id then
      raise exception 'The company of a record cannot be changed.';
    end if;
  elsif auth.uid() is not null and new.company_id is distinct from public.default_company_id()
        and new.company_id is distinct from public.try_uuid(current_setting('hear.new_company', true)) then
    raise exception 'The company is set by the server.';
  end if;
  return new;
end
$fn$;

create or replace function public.list_companies() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Hear System Admin can see companies.';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'code', c.code,
      'status', case
        when c.status <> 'active' then 'suspended'
        when exists (select 1 from public.profiles p where p.company_id = c.id and p.active
                     and p.role in ('hr', 'admin') and not p.must_change_password) then 'active'
        else 'inactive' end,
      'hrName', hr.name, 'hrEmail', hr.email,
      'people', (select count(*) from public.profiles p
                 where p.company_id = c.id and p.active and p.role <> 'admin'),
      'createdAt', public.iso(c.created_at))
    order by c.created_at, c.id)
    from public.companies c
    left join lateral (select p.name, p.email from public.profiles p
                       where p.company_id = c.id and p.role = 'hr'
                       order by p.created_at, p.id limit 1) hr on true), '[]'::jsonb);
end
$$;

create or replace function public.create_company(p_company text, p_hr_email text, p_hr_name text default '')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  nm text := trim(coalesce(p_company, ''));
  em text := lower(trim(coalesce(p_hr_email, '')));
  hr_name text := trim(coalesce(p_hr_name, ''));
  base text;
  v_code text;
  n integer := 1;
  co uuid;
  inv public.invitations;
  temp text := 'Hear-' || public.rand_code(6);
  uid uuid := gen_random_uuid();
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Hear System Admin can add companies.';
  end if;
  if length(nm) not between 2 and 120 then raise exception 'Enter the company name.'; end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception 'Enter a valid email address.'; end if;
  if exists (select 1 from public.companies where lower(name) = lower(nm)) then
    raise exception 'A company with this name is already in Hear.';
  end if;
  if exists (select 1 from public.profiles where email = em)
     or exists (select 1 from auth.users where lower(email) = em) then
    raise exception 'Someone already has an account with this email.';
  end if;

  base := left(upper(regexp_replace(nm, '[^A-Za-z0-9]', '', 'g')), 6);
  if length(base) < 2 then base := 'CO'; end if;
  v_code := base;
  while exists (select 1 from public.companies where code = v_code) loop
    n := n + 1;
    v_code := left(base, 8 - length(n::text)) || n;
  end loop;

  perform set_config('hear.adding_company', 'on', true);
  insert into public.companies (name, code) values (nm, v_code) returning id into co;
  perform set_config('hear.adding_company', '', true);
  perform set_config('hear.new_company', co::text, true);
  insert into public.company_settings (company_id) values (co);
  perform public.seed_company_lists(co);
  insert into public.audit_log (company_id, action) values (co, 'Company created');

  insert into public.invitations (company_id, email, name, role)
  values (co, em, hr_name, 'hr') returning * into inv;
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
    em, extensions.crypt(temp, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', hr_name, 'invite_token', inv.token), now(), now(),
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
  update public.profiles set must_change_password = true where id = uid;
  perform set_config('hear.pw_write', '', true);
  perform set_config('hear.new_company', '', true);
  if not exists (select 1 from public.profiles where id = uid) then
    raise exception 'The company could not be created. Try again.';
  end if;

  perform public.write_audit('Added the company ' || nm || ' and invited ' || em || ' as its HR officer');
  return jsonb_build_object('companyId', co, 'email', em, 'tempPassword', temp);
end
$$;

-- ---------------------------------------------------------------------------
-- Invitations without a name (revisions #15), and the new company's HR password email.
-- ---------------------------------------------------------------------------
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
  -- The name is optional: the person enters their own at first sign-in (Hear revisions #15).
  if length(nm) > 120 then raise exception 'Keep the name under 120 characters.'; end if;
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
    -- FSudo's System Admin also sends a new company's HR officer their password (revisions #23).
    select * into t from public.profiles
    where email = lower(ref)
      and (company_id = me.company_id or (public.is_platform_admin() and role = 'hr'));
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

-- Grants: the new helpers stay internal; signed-in people call only what the app uses.
revoke execute on function public.seed_company_lists(uuid), public.is_platform_admin(),
  public.chat_sender_role(public.cases, uuid), public.guard_company_id(), public.setup_company(text, text)
  from public, anon, authenticated;
revoke execute on function public.list_companies(), public.create_company(text, text, text),
  public.can_use_chat_object(text, boolean),
  public.send_message(uuid, text, text, jsonb), public.list_messages(uuid, text),
  public.submit_report(jsonb)
  from public, anon;
grant execute on function public.list_companies(), public.create_company(text, text, text),
  public.can_use_chat_object(text, boolean),
  public.send_message(uuid, text, text, jsonb), public.list_messages(uuid, text),
  public.submit_report(jsonb)
  to authenticated;

commit;
