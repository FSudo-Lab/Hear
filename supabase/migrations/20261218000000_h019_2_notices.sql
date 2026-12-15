-- H-019.2 slice 2: notices on Supabase.
--
-- Drafting and sending the Notice to Explain (NTE) and Notice of Decision
-- (NOD), approving or returning them, the reported employee's written
-- explanation, and HR proceeding once the explanation deadline has passed.
-- Same rules as the demo backend (src/lib/mock/server.ts): every check runs
-- here, in security definer functions, and the case row is locked so two
-- people acting at once cannot both win. The first approver to decide counts
-- (H-021).
--
-- Every function is "create or replace", so the file is safe to run again.

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function public.doc_label(k public.doc_kind) returns text
language sql immutable set search_path = '' as $$
  select case k when 'nte' then 'Notice to Explain'
                when 'explanation' then 'Written Explanation'
                else 'Notice of Decision' end
$$;

-- One document as the person asking may see it; same shape as in get_case.
create or replace function public.doc_json(c public.cases, d public.case_documents, p_user uuid, rel text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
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
$$;

-- The caller's saved eSignature as stamped on a notice, or null.
create or replace function public.my_signature_stamp() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', p.name, 'image', s.data_url, 'signedAt', public.iso(now()))
  from public.profile_signatures s join public.profiles p on p.id = s.user_id
  where s.user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------
-- Save or send a notice or the written explanation
-- ---------------------------------------------------------------------------
create or replace function public.save_document(p_case uuid, p_kind text, p_fields jsonb,
  p_submit boolean, p_signature boolean, p_ai_assisted boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.cases;
  rel text;
  perms jsonb;
  k public.doc_kind;
  required text[];
  f text;
  clean jsonb := '{}'::jsonb;
  sig jsonb;
  d public.case_documents;
  label text;
begin
  select * into c from public.cases where id = p_case for update;
  if c.id is not null then rel := public.case_relation(c, me); end if;
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  if p_kind not in ('nte', 'explanation', 'nod') then
    raise exception 'Unknown document type.';
  end if;
  k := p_kind::public.doc_kind;
  perms := public.case_perms(c, me, rel);

  if k = 'nte' and not (perms ->> 'draftNte')::boolean then
    raise exception '%', case when c.status = 'nte_review'
      then 'The NTE is already waiting for approval.'
      else 'An NTE can be drafted only after the report is approved and while the case is under investigation.' end;
  end if;
  if k = 'nod' and not (perms ->> 'draftNod')::boolean then
    raise exception 'A NOD can be drafted only after the explanation is received or the deadline has passed.';
  end if;
  if k = 'explanation' and not (perms ->> 'submitExplanation')::boolean then
    raise exception 'You can reply only to an issued Notice to Explain.';
  end if;

  -- Text fields only, with a size limit.
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'The document could not be read. Refresh and try again.';
  end if;
  if length(p_fields::text) > 200000 then
    raise exception 'This document is too long. Shorten it and try again.';
  end if;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into clean
  from jsonb_each(p_fields) e where jsonb_typeof(e.value) = 'string';

  if coalesce(p_submit, false) then
    required := case k
      when 'nte' then array['to', 'subject', 'allegations', 'policy', 'instructions']
      when 'explanation' then array['body']
      else array['to', 'subject', 'employmentStatus', 'findings', 'penalty', 'resolutionSummary'] end;
    foreach f in array required loop
      if trim(coalesce(clean ->> f, '')) = '' then
        raise exception 'Fill in "%" before submitting.', case f
          when 'resolutionSummary' then 'Resolution summary'
          when 'employmentStatus' then 'Employment status'
          else upper(left(f, 1)) || substr(f, 2) end;
      end if;
    end loop;
    if k = 'nod' and trim(coalesce(clean ->> 'effectivity', '')) = 'Effective on' then
      raise exception 'Choose an effectivity date before submitting.';
    end if;
  end if;

  if coalesce(p_signature, false) then
    sig := public.my_signature_stamp();
    if sig is null then raise exception 'Save your eSignature in Settings first.'; end if;
  end if;
  clean := clean || jsonb_build_object('caseCode', c.code);

  select * into d from public.case_documents
  where case_id = c.id and kind = k and status = 'draft' and author_id = me
  order by version desc limit 1;
  if d.id is null then
    insert into public.case_documents (case_id, kind, version, status, fields, author_id,
      signature, ai_assisted)
    values (c.id, k,
      coalesce((select max(version) from public.case_documents where case_id = c.id and kind = k), 0) + 1,
      'draft', clean, me, sig, coalesce(p_ai_assisted, false))
    returning * into d;
  else
    update public.case_documents set fields = clean, signature = sig,
      ai_assisted = ai_assisted or coalesce(p_ai_assisted, false)
    where id = d.id returning * into d;
  end if;

  if coalesce(p_submit, false) then
    label := public.doc_label(k);
    if k = 'explanation' then
      update public.case_documents set status = 'submitted', created_at = now()
      where id = d.id returning * into d;
      update public.cases set status = 'explanation_received', updated_at = now(),
        version = version + 1 where id = c.id;
      perform public.add_case_log(c.id, 'Written explanation submitted', me, 'accused',
        'Explanation received');
      if c.assigned_hr_id is not null then
        perform public.notify(c.assigned_hr_id, c.id, 'Explanation received',
          c.code || ': the employee replied to the NTE.', 'statusChanges');
      end if;
    else
      update public.case_documents set status = 'pending_approval', created_at = now()
      where id = d.id returning * into d;
      update public.cases set
        status = case when k = 'nte' then 'nte_review'::public.case_status else 'nod_review' end,
        updated_at = now(), version = version + 1
      where id = c.id;
      perform public.add_case_log(c.id,
        label || ' v' || d.version || ' sent for approval'
          || case when d.ai_assisted then ' (AI-assisted, reviewed by HR)' else '' end,
        me, 'staff');
      perform public.request_approval(c.id, upper(k::text) || ' to approve',
        c.code || ': ' || label || ' v' || d.version || ' is waiting for an approver''s decision.');
    end if;
    select * into c from public.cases where id = c.id;
  end if;

  return public.doc_json(c, d, me, rel);
end
$$;

-- ---------------------------------------------------------------------------
-- Approve or return a notice (first approver to decide counts)
-- ---------------------------------------------------------------------------
create or replace function public.decide_document(p_doc uuid, p_approve boolean, p_remarks text,
  p_sign boolean)
returns void
language plpgsql security definer set search_path = '' as $$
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
  select * into d from public.case_documents where id = p_doc;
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
$$;

-- ---------------------------------------------------------------------------
-- HR moves on once the explanation deadline has passed
-- ---------------------------------------------------------------------------
create or replace function public.proceed_without_explanation(p_case uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  c public.cases;
  rel text;
begin
  select * into c from public.cases where id = p_case for update;
  if c.id is not null then rel := public.case_relation(c, me); end if;
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  if not (public.case_perms(c, me, rel) ->> 'proceedWithoutExplanation')::boolean then
    raise exception 'HR can proceed only after the explanation deadline has passed.';
  end if;
  update public.cases set status = 'explanation_received', explanation_lapsed = true,
    updated_at = now(), version = version + 1
  where id = c.id;
  perform public.add_case_log(c.id, 'Explanation deadline lapsed; HR proceeded to decision', me,
    'all', 'Explanation period ended');
  perform public.notify(c.accused_id, c.id, 'Explanation period ended',
    c.code || ': the case will be decided on the available records.', 'statusChanges');
end
$$;

-- ---------------------------------------------------------------------------
-- Grants: the three actions for signed-in users; helpers stay internal.
-- ---------------------------------------------------------------------------
revoke execute on function public.doc_label(public.doc_kind),
  public.doc_json(public.cases, public.case_documents, uuid, text),
  public.my_signature_stamp(),
  public.save_document(uuid, text, jsonb, boolean, boolean, boolean),
  public.decide_document(uuid, boolean, text, boolean),
  public.proceed_without_explanation(uuid)
from public, anon, authenticated;

grant execute on function public.save_document(uuid, text, jsonb, boolean, boolean, boolean),
  public.decide_document(uuid, boolean, text, boolean),
  public.proceed_without_explanation(uuid)
to authenticated;
