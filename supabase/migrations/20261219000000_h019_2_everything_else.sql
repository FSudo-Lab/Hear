-- H-019.2 slices 3 and 4, plus H-016 on Supabase. Everything the demo backend still did
-- alone moves here: people in a case and case invitations, the case chat, evidence files,
-- statistics and the CSV export, HR's activity log, company settings, Code of Conduct
-- editing and file imports, and accounts created with a temporary password.
--
-- Runs after 20261218000000_h019_2_notices.sql. Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
-- Accounts created by HR or the System Admin start with a temporary password (H-016).
alter table public.profiles add column if not exists must_change_password boolean not null default false;

-- Only Hear's own functions clear or set it, never a direct update.
create or replace function public.guard_profile_password() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.must_change_password is distinct from old.must_change_password
     and auth.uid() is not null
     and coalesce(current_setting('hear.pw_write', true), '') <> 'on' then
    raise exception 'These account fields cannot be changed.';
  end if;
  return new;
end
$$;
drop trigger if exists guard_profile_password on public.profiles;
create trigger guard_profile_password before update on public.profiles
  for each row execute function public.guard_profile_password();

-- HR invites someone with a Hear account to a case (H-016). They join once they accept.
create table if not exists public.case_invites (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  email text not null,
  name text not null,
  role text not null check (role in ('witness', 'approver', 'involved')),
  token text not null unique,
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  removed_at timestamptz
);
create index if not exists case_invites_case on public.case_invites (case_id);
create index if not exists case_invites_user on public.case_invites (user_id);
alter table public.case_invites enable row level security;
drop policy if exists "read case invites" on public.case_invites;
create policy "read case invites" on public.case_invites for select to authenticated
  using (user_id = auth.uid() or public.is_case_staff(case_id));
revoke all on public.case_invites from anon;

-- ---------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------
-- The caller's relation to a case, or the same "no access" error for missing and forbidden.
create or replace function public.case_rel_or_fail(p_case uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.cases;
  rel text;
begin
  select * into c from public.cases where id = p_case;
  if c.id is not null then rel := public.case_relation(c, auth.uid()); end if;
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  return rel;
end
$$;

create or replace function public.case_can(p_case uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.cases;
  rel text;
begin
  select * into c from public.cases where id = p_case;
  if c.id is null then return false; end if;
  rel := public.case_relation(c, auth.uid());
  if rel is null then return false; end if;
  return coalesce((public.case_perms(c, auth.uid(), rel) ->> p_perm)::boolean, false);
end
$$;

create or replace function public.invite_role_label(p_role text) returns text
language sql immutable set search_path = '' as $$
  select case p_role when 'witness' then 'Witness' when 'approver' then 'Approver'
    else 'Person involved' end
$$;

create or replace function public.invite_json(i public.case_invites) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', i.id, 'name', i.name, 'email', i.email, 'role', i.role,
    'status', case when i.accepted_at is null then 'pending' else 'accepted' end,
    'token', i.token, 'userId', i.user_id)
$$;

-- ---------------------------------------------------------------------------
-- People in a case
-- ---------------------------------------------------------------------------
create or replace function public.add_participant(p_case uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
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
  select * into t from public.profiles where id = p_user and active;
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
$$;

create or replace function public.remove_participant(p_case uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
begin
  select * into c from public.cases where id = p_case;
  if not (public.case_perms(c, me, rel) ->> 'manageParticipants')::boolean then
    raise exception 'Only HR can remove people from the case chat.';
  end if;
  delete from public.case_participants where case_id = c.id and user_id = p_user;
  update public.case_invites set removed_at = now()
  where case_id = c.id and user_id = p_user and removed_at is null;
  perform public.touch_case(c.id);
  perform public.add_case_log(c.id,
    case when p_user = c.reporter_id then 'Reporter'
      else coalesce((select name from public.profiles where id = p_user), 'Former user') end
      || ' removed from the case chat',
    me, 'staff');
end
$$;

-- ---------------------------------------------------------------------------
-- Case invitations (H-016)
-- ---------------------------------------------------------------------------
create or replace function public.invite_to_case(p_case uuid, p_user uuid, p_email text, p_role text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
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
    select * into t from public.profiles where id = p_user;
  else
    select * into t from public.profiles where email = em;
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
$$;

create or replace function public.remove_case_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  inv public.case_invites;
  rel text;
  c public.cases;
begin
  select * into inv from public.case_invites where id = p_invite;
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
$$;

create or replace function public.list_case_invites(p_case uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  rel text := public.case_rel_or_fail(p_case);
begin
  if rel <> 'hr' then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(public.invite_json(i) order by i.created_at desc)
    from public.case_invites i where i.case_id = p_case and i.removed_at is null), '[]'::jsonb);
end
$$;

create or replace function public.get_case_invite(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  inv public.case_invites;
  c public.cases;
begin
  if not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  select * into inv from public.case_invites where token = upper(trim(coalesce(p_token, '')));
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
$$;

create or replace function public.my_pending_case_invites() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'token', i.token, 'caseId', c.id, 'code', c.code, 'role', i.role,
      'invitedBy', coalesce((select name from public.profiles where id = i.invited_by), 'HR'))
    order by i.created_at desc), '[]'::jsonb)
  from public.case_invites i
  join public.cases c on c.id = i.case_id
  where i.user_id = auth.uid() and i.removed_at is null and i.accepted_at is null
    and public.is_active_user()
$$;

create or replace function public.accept_case_invite(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  inv public.case_invites;
  c public.cases;
begin
  if not public.is_active_user() then
    raise exception 'Your session ended. Sign in again to continue.';
  end if;
  select * into inv from public.case_invites where token = upper(trim(coalesce(p_token, '')));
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
$$;

-- ---------------------------------------------------------------------------
-- Evidence files (private "evidence" bucket; objects live under <case id>/...)
-- ---------------------------------------------------------------------------
create or replace function public.list_evidence(p_case uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
begin
  select * into c from public.cases where id = p_case;
  if not (public.case_perms(c, me, rel) ->> 'viewEvidence')::boolean then
    return '[]'::jsonb;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'caseId', e.case_id, 'fileName', e.file_name, 'mime', e.mime, 'size', e.size,
      'uploaderLabel', public.actor_label(c, e.uploader_id, me, rel),
      'uploadedAt', public.iso(e.uploaded_at))
    order by e.uploaded_at, e.file_name)
    from public.case_evidence e
    where e.case_id = c.id and (rel <> 'reporter' or e.uploader_id = me)), '[]'::jsonb);
end
$$;

-- Storage policy checks: may this user put a file in this case's folder, or open this object?
create or replace function public.can_upload_evidence(p_case uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_case is not null and public.case_can(p_case, 'uploadEvidence')
$$;

create or replace function public.can_upload_evidence_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_upload_evidence(public.try_uuid(split_part(p_name, '/', 1)))
$$;

create or replace function public.can_open_evidence_object(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.case_evidence;
  c public.cases;
  rel text;
begin
  select * into e from public.case_evidence where storage_path = p_name;
  if e.id is null then
    -- The uploader may read back a file in a folder they can upload to, before it is listed.
    return public.can_upload_evidence_object(p_name);
  end if;
  select * into c from public.cases where id = e.case_id;
  rel := public.case_relation(c, auth.uid());
  return rel is not null
    and (public.case_perms(c, auth.uid(), rel) ->> 'viewEvidence')::boolean
    and (rel <> 'reporter' or e.uploader_id = auth.uid());
end
$$;

create or replace function public.add_evidence_files(p_case uuid, p_files jsonb,
  p_with_report boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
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
    if coalesce(f ->> 'path', '') not like c.id::text || '/%' then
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
$$;

-- Where to open one piece of evidence: a link, or a storage path to sign.
create or replace function public.open_evidence(p_evidence uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.case_evidence;
  c public.cases;
  rel text;
begin
  select * into e from public.case_evidence where id = p_evidence;
  if e.id is null then raise exception 'File not found.'; end if;
  rel := public.case_rel_or_fail(e.case_id);
  select * into c from public.cases where id = e.case_id;
  if not ((public.case_perms(c, auth.uid(), rel) ->> 'viewEvidence')::boolean
          and (rel <> 'reporter' or e.uploader_id = auth.uid())) then
    raise exception 'You do not have access to this file.';
  end if;
  return jsonb_build_object('url', e.url, 'path', e.storage_path);
end
$$;

drop policy if exists "upload case evidence" on storage.objects;
create policy "upload case evidence" on storage.objects for insert to authenticated
  with check (bucket_id = 'evidence' and public.can_upload_evidence_object(name));
drop policy if exists "open case evidence" on storage.objects;
create policy "open case evidence" on storage.objects for select to authenticated
  using (bucket_id = 'evidence' and public.can_open_evidence_object(name));

-- ---------------------------------------------------------------------------
-- Case chat
-- ---------------------------------------------------------------------------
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
      'senderLabel', public.actor_label(c, m.sender_id, me, rel))
    order by m.created_at, m.id)
    from public.case_messages m
    where m.case_id = c.id and m.channel = p_channel::public.chat_channel), '[]'::jsonb);
end
$$;

create or replace function public.send_message(p_case uuid, p_channel text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  p jsonb;
  body text := trim(coalesce(p_body, ''));
  sender public.profiles;
  r uuid;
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
  if length(body) < 1 or length(body) > 2000 then
    raise exception 'Messages must be between 1 and 2,000 characters.';
  end if;
  insert into public.case_messages (case_id, channel, sender_id, body)
  values (c.id, p_channel::public.chat_channel, me, body);

  for r in
    select distinct x from unnest(
      case when p_channel = 'private' then
        array[case when rel = 'reporter' then c.assigned_hr_id else c.reporter_id end]
      else array[c.assigned_hr_id]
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
-- HR's activity log: case timelines HR may see, personal activity and the audit trail
-- ---------------------------------------------------------------------------
create or replace function public.list_activity_log(p_filter text default 'all') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
        where r.rel is not null and public.audience_ok(l.audience, r.rel)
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
        where not au.personal or a.role is distinct from 'admin'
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
$$;

-- ---------------------------------------------------------------------------
-- Statistics and CSV export
-- ---------------------------------------------------------------------------
create or replace function public.get_stats(p_from date default null, p_to date default null,
  p_category uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles;
  result jsonb;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or not me.active
     or (me.role = 'employee' and not me.approver_tagged) then
    raise exception 'Statistics are available to HR, approvers and the System Admin.';
  end if;
  with cs as (
    select c.*, public.case_category(c) cat, public.case_department(c) dep
    from public.cases c
    where (p_from is null or (c.created_at at time zone 'UTC')::date >= p_from)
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
$$;

-- Rows for the CSV export. HR exports the cases it handles from the given list; the System
-- Admin exports every case. The reporter's identity is never exported, for any role.
create or replace function public.export_case_rows(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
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
  where my = 'admin'
     or (c.id = any (coalesce(p_ids, '{}')) and public.case_relation(c, me) = 'hr');
  n := jsonb_array_length(rows);
  perform public.write_audit('Exported ' || n || ' case(s) to CSV');
  return rows;
end
$$;

-- ---------------------------------------------------------------------------
-- Company settings
-- ---------------------------------------------------------------------------
create or replace function public.update_company_settings(p_visibility text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  prev public.name_visibility;
begin
  if public.my_role() is null or public.my_role() not in ('hr', 'admin')
     or not public.is_active_user() then
    raise exception 'Only HR or the System Admin can change company settings.';
  end if;
  select reporter_name_visibility into prev from public.company_settings limit 1;
  if p_visibility is null then
    return jsonb_build_object('reporterNameVisibility', coalesce(prev, 'hidden'));
  end if;
  if p_visibility not in ('hidden', 'shown') then raise exception 'Choose Hidden or Shown.'; end if;
  if prev is distinct from p_visibility::public.name_visibility then
    update public.company_settings
    set reporter_name_visibility = p_visibility::public.name_visibility, updated_at = now()
    where id;
    perform public.write_audit('Changed "Reporter name visible to reported employee" from '
      || case when prev = 'shown' then 'Shown' else 'Hidden' end || ' to '
      || case when p_visibility = 'shown' then 'Shown' else 'Hidden' end);
  end if;
  return jsonb_build_object('reporterNameVisibility', p_visibility);
end
$$;

-- ---------------------------------------------------------------------------
-- Code of Conduct editing (HR). Imported source files go in the private "coc-sources" bucket.
-- ---------------------------------------------------------------------------
create or replace function public.need_coc_editor() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.my_role() is distinct from 'hr' or not public.is_active_user() then
    raise exception 'Only HR can edit and publish the Code of Conduct.';
  end if;
end
$$;

create or replace function public.check_coc_sections(p_sections jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  s jsonb;
begin
  if jsonb_typeof(p_sections) <> 'array' then raise exception 'The draft could not be saved.'; end if;
  if jsonb_array_length(p_sections) > 500 then
    raise exception 'Keep the Code of Conduct under 500 sections.';
  end if;
  for s in select * from jsonb_array_elements(p_sections) loop
    if jsonb_typeof(s) <> 'object' then raise exception 'The draft could not be saved.'; end if;
    if length(coalesce(s ->> 'title', '')) > 150 then
      raise exception 'Keep section titles under 150 characters.';
    end if;
    if length(coalesce(s ->> 'content', '')) > 20000 then
      raise exception 'Keep each section under 20000 characters.';
    end if;
  end loop;
end
$$;

create or replace function public.coc_draft_json() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  d public.coc_draft;
  live public.coc_versions;
begin
  select * into d from public.coc_draft limit 1;
  select * into live from public.coc_versions order by version desc limit 1;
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
$$;

create or replace function public.get_coc_draft() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.need_coc_editor();
  return public.coc_draft_json();
end
$$;

create or replace function public.save_coc_draft(p_sections jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.need_coc_editor();
  perform public.check_coc_sections(p_sections);
  insert into public.coc_draft (id, sections, based_on_version, updated_at, updated_by)
  values (true, p_sections, (select max(version) from public.coc_versions), now(), auth.uid())
  on conflict (id) do update
    set sections = excluded.sections, updated_at = now(), updated_by = auth.uid();
  return public.coc_draft_json();
end
$$;

create or replace function public.discard_coc_draft() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public.need_coc_editor();
  delete from public.coc_draft where id;
  return public.coc_draft_json();
end
$$;

create or replace function public.publish_coc() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.coc_draft;
  secs jsonb;
  v integer;
  n integer;
begin
  perform public.need_coc_editor();
  select * into d from public.coc_draft limit 1;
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
  v := coalesce((select max(version) from public.coc_versions), 0) + 1;
  insert into public.coc_versions (version, sections, published_by) values (v, secs, auth.uid());
  delete from public.coc_draft where id;
  perform public.write_audit('Published Code of Conduct version ' || v || ' (' || n || ' sections)');
  perform public.write_audit('Published Code of Conduct version ' || v, true);
  return jsonb_build_object('version', v, 'sections', secs,
    'publishedAt', public.iso(now()),
    'publishedByLabel', coalesce((select name from public.profiles where id = auth.uid()), 'HR'));
end
$$;

-- A draft read from an uploaded file. The file itself is already in "coc-sources".
create or replace function public.save_coc_import(p_sections jsonb, p_source jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  path text := p_source ->> 'path';
begin
  perform public.need_coc_editor();
  perform public.check_coc_sections(p_sections);
  if path is null or not exists (select 1 from storage.objects o
                                 where o.bucket_id = 'coc-sources' and o.name = path) then
    raise exception 'The file could not be imported. Try again.';
  end if;
  insert into public.coc_draft (id, sections, based_on_version, updated_at, updated_by, source)
  values (true, p_sections, (select max(version) from public.coc_versions), now(), auth.uid(),
    jsonb_build_object('fileName', left(coalesce(p_source ->> 'fileName', 'file'), 255),
      'mime', coalesce(p_source ->> 'mime', 'application/octet-stream'),
      'size', coalesce((p_source ->> 'size')::bigint, 0), 'importedAt', public.iso(now()),
      'text', left(coalesce(p_source ->> 'text', ''), 200000),
      'warnings', coalesce(p_source -> 'warnings', '[]'::jsonb), 'path', path))
  on conflict (id) do update
    set sections = excluded.sections, based_on_version = excluded.based_on_version,
        updated_at = now(), updated_by = auth.uid(), source = excluded.source;
  perform public.write_audit('Imported a Code of Conduct draft from "'
    || coalesce(p_source ->> 'fileName', 'file') || '"');
  return public.coc_draft_json();
end
$$;

create or replace function public.coc_source_path() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  path text;
begin
  perform public.need_coc_editor();
  select source ->> 'path' into path from public.coc_draft limit 1;
  if path is null then raise exception 'This draft was not imported from a file.'; end if;
  return path;
end
$$;

drop policy if exists "hr uploads coc sources" on storage.objects;
create policy "hr uploads coc sources" on storage.objects for insert to authenticated
  with check (bucket_id = 'coc-sources' and public.is_hr());
drop policy if exists "hr reads coc sources" on storage.objects;
create policy "hr reads coc sources" on storage.objects for select to authenticated
  using (bucket_id = 'coc-sources' and public.is_hr());

-- ---------------------------------------------------------------------------
-- Accounts with a temporary password (H-016): HR or the System Admin creates the account,
-- the person gets the password by email and must choose their own at first sign-in.
-- ---------------------------------------------------------------------------
create or replace function public.create_account(p_name text, p_email text, p_role public.hear_role,
  p_department_id uuid, p_give_approver boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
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
  select * into inv from public.invitations where email = em and accepted_at is null for update;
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
$$;

create or replace function public.complete_temporary_password(p_new text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.profiles;
  enc text;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or not p.active then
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
$$;

-- ---------------------------------------------------------------------------
-- Grants: callable functions for signed-in users only; every helper stays internal.
-- ---------------------------------------------------------------------------
revoke execute on function
  public.guard_profile_password(), public.case_rel_or_fail(uuid), public.case_can(uuid, text),
  public.invite_role_label(text), public.invite_json(public.case_invites),
  public.add_participant(uuid, uuid), public.remove_participant(uuid, uuid),
  public.invite_to_case(uuid, uuid, text, text), public.remove_case_invite(uuid),
  public.list_case_invites(uuid), public.get_case_invite(text), public.my_pending_case_invites(),
  public.accept_case_invite(text), public.list_evidence(uuid), public.can_upload_evidence(uuid),
  public.can_upload_evidence_object(text), public.can_open_evidence_object(text), public.add_evidence_files(uuid, jsonb, boolean),
  public.open_evidence(uuid), public.list_messages(uuid, text), public.send_message(uuid, text, text),
  public.list_activity_log(text), public.get_stats(date, date, uuid), public.export_case_rows(uuid[]),
  public.update_company_settings(text), public.need_coc_editor(), public.check_coc_sections(jsonb),
  public.coc_draft_json(), public.get_coc_draft(), public.save_coc_draft(jsonb),
  public.discard_coc_draft(), public.publish_coc(), public.save_coc_import(jsonb, jsonb),
  public.coc_source_path(),
  public.create_account(text, text, public.hear_role, uuid, boolean),
  public.complete_temporary_password(text)
  from public, anon, authenticated;

grant execute on function
  public.add_participant(uuid, uuid), public.remove_participant(uuid, uuid),
  public.invite_to_case(uuid, uuid, text, text), public.remove_case_invite(uuid),
  public.list_case_invites(uuid), public.get_case_invite(text), public.my_pending_case_invites(),
  public.accept_case_invite(text), public.list_evidence(uuid),
  -- Storage policies run as the signed-in user, so these two must be callable.
  public.can_upload_evidence_object(text), public.can_open_evidence_object(text),
  public.add_evidence_files(uuid, jsonb, boolean),
  public.open_evidence(uuid), public.list_messages(uuid, text), public.send_message(uuid, text, text),
  public.list_activity_log(text), public.get_stats(date, date, uuid), public.export_case_rows(uuid[]),
  public.update_company_settings(text), public.get_coc_draft(), public.save_coc_draft(jsonb),
  public.discard_coc_draft(), public.publish_coc(), public.save_coc_import(jsonb, jsonb),
  public.coc_source_path(),
  public.create_account(text, text, public.hear_role, uuid, boolean),
  public.complete_temporary_password(text)
  to authenticated;
