-- Case chat, from the review call of Dec 21:
--   * HR adds people to a case directly: no invitation to accept ("add na direct").
--   * Once the Notice to Explain is issued, the people named in the report join the case chat
--     on their own, with the reporter and the reported employee. HR may still remove anyone,
--     and a person HR removes is not added back.
--   * The private chat is between the reporter and the reported employee only, from the Notice
--     to Explain on ("ang may private chat lang si reporter, yung nag-report and yung nareport").
--     It is a new channel, "parties". The earlier private chat between the reporter and HR takes
--     no new messages; the two of them can still read what was said there.

-- A new value cannot be used in the transaction that adds it, so nothing below names it outside
-- a function body (those are read when they run).
alter type public.chat_channel add value if not exists 'parties';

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
  earlier_private boolean := exists (select 1 from public.case_messages m
                                     where m.case_id = c.id and m.channel::text = 'private');
begin
  return jsonb_build_object(
    'viewReporter', rel <> 'accused' or c.reporter_name_visibility = 'shown',
    'viewEvidence', rel in ('hr', 'approver', 'reporter'),
    'uploadEvidence', rel in ('reporter', 'hr') and not closed,
    -- The earlier reporter–HR chat: read only, and only when something was said there.
    'viewPrivateChat', rel in ('reporter', 'hr') and earlier_private,
    'viewPartiesChat', rel in ('reporter', 'accused') and public.notice_issued(c.status),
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

-- Which permission opens a chat, to read it or to post in it.
create or replace function public.chat_perm(p_channel text, p_post boolean) returns text
language sql immutable set search_path = '' as $$
  select case p_channel
    when 'group' then case when p_post then 'postGroupChat' else 'viewGroupChat' end
    when 'parties' then 'viewPartiesChat'
    when 'private' then case when p_post then null else 'viewPrivateChat' end
  end
$$;

create or replace function public.can_use_chat_object(p_name text, p_post boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_case uuid := public.try_uuid(split_part(p_name, '/', 1));
  v_perm text := public.chat_perm(split_part(p_name, '/', 2), p_post);
begin
  if v_case is null or v_perm is null then return false; end if;
  return public.case_can(v_case, v_perm)
    and (not p_post or exists (select 1 from public.cases c where c.id = v_case
                               and c.status not in ('closed', 'rejected')));
end
$$;

create or replace function public.list_messages(p_case uuid, p_channel text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  rel text := public.case_rel_or_fail(p_case);
  c public.cases;
  v_perm text := public.chat_perm(p_channel, false);
begin
  select * into c from public.cases where id = p_case;
  if v_perm is null or not coalesce((public.case_perms(c, me, rel) ->> v_perm)::boolean, false) then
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
    where m.case_id = c.id and m.channel::text = p_channel), '[]'::jsonb);
end
$$;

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
  v_perm text := public.chat_perm(p_channel, true);
  r uuid;
  att jsonb := null;
begin
  select * into c from public.cases where id = p_case;
  select * into sender from public.profiles where id = me;
  p := public.case_perms(c, me, rel);
  if c.status in ('closed', 'rejected') then
    raise exception 'This case is closed. The conversation is kept for the record.';
  end if;
  if p_channel = 'private' then
    raise exception 'The private chat with HR has closed. Use the case chat.';
  end if;
  if v_perm is null or not coalesce((p ->> v_perm)::boolean, false) then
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
      case when p_channel = 'parties' then
        array[case when me = c.reporter_id then c.accused_id else c.reporter_id end]
      else array[c.assigned_hr_id, c.reporter_id,
                 case when public.notice_issued(c.status) then c.accused_id end]
           || coalesce((select array_agg(cp.user_id) from public.case_participants cp
                        where cp.case_id = c.id), '{}'::uuid[]) end) x
    where x is not null and x <> me
  loop
    perform public.notify(r, c.id,
      case when p_channel = 'parties' then 'New private message' else 'New message in case chat' end,
      c.code || ': ' || case when me = c.reporter_id and r = c.accused_id
                               and c.reporter_name_visibility = 'hidden'
                             then 'Confidential reporter' else sender.name end || ' sent a message.',
      'messages');
  end loop;
  perform public.touch_case(c.id);
  perform public.write_audit(case when p_channel = 'parties' then 'Sent a private message'
                                  else 'Sent a message in case chat' end, true);
end
$$;


-- ---------------------------------------------------------------------------
-- HR adds a person to the case directly. The invitation row is kept as the record of who added
-- whom and in what part; it is accepted at once.
-- ---------------------------------------------------------------------------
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
    raise exception 'Only HR can add people to a case.';
  end if;
  if p_role is null or p_role not in ('witness', 'approver', 'involved') then
    raise exception 'Choose a part in the case for this person.';
  end if;
  if p_user is not null then
    select * into t from public.profiles where id = p_user and company_id = public.my_company_id();
  else
    select * into t from public.profiles where email = em and company_id = public.my_company_id();
  end if;
  if t.id is null or not t.active then
    return jsonb_build_object('sent', false, 'message',
      coalesce(nullif(t.name, ''), nullif(em, ''), 'That person')
      || ' doesn''t have a Hear account yet, so they weren''t added.');
  end if;
  if t.role = 'admin' then raise exception 'System Admin accounts are not added to a case.'; end if;
  if t.id = c.accused_id and not public.notice_issued(c.status) then
    raise exception '% is the reported employee. They can join the case once the Notice to Explain is issued.', t.name;
  end if;
  if exists (select 1 from public.case_participants where case_id = c.id and user_id = t.id) then
    raise exception '% is already in this case.', t.name;
  end if;
  -- An invitation from before this change is replaced by the person joining now.
  update public.case_invites set removed_at = now()
  where case_id = c.id and user_id = t.id and removed_at is null and accepted_at is null;
  insert into public.case_invites (case_id, user_id, email, name, role, token, invited_by, accepted_at)
  values (c.id, t.id, t.email, t.name, p_role, public.rand_code(20), me, now())
  returning * into inv;
  insert into public.case_participants (case_id, user_id) values (c.id, t.id)
  on conflict do nothing;
  perform public.touch_case(c.id);
  perform public.add_case_log(c.id,
    t.name || ' was added to the case as ' || public.invite_role_label(p_role), me, 'staff');
  perform public.notify(t.id, c.id, 'Added to a case',
    'HR added you to ' || c.code || ' as ' || public.invite_role_label(p_role) || '.', 'messages');
  return jsonb_build_object('sent', true,
    'invite', public.invite_json(inv) || jsonb_build_object('code', c.code));
end
$function$;


-- ---------------------------------------------------------------------------
-- The people named in the report join the case chat once the Notice to Explain is issued.
-- ---------------------------------------------------------------------------
create or replace function public.add_named_people(c public.cases) returns setof uuid
language sql security definer set search_path = '' as $$
  insert into public.case_participants (case_id, user_id, company_id)
  select c.id, p.id, c.company_id
  from public.profiles p
  where p.id = any (c.involved_ids)
    and p.company_id = c.company_id and p.active and p.role <> 'admin'
    and p.id is distinct from c.reporter_id and p.id is distinct from c.accused_id
  on conflict do nothing
  returning user_id
$$;

create or replace function public.join_named_people_on_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  added uuid;
begin
  if public.notice_issued(new.status) and not public.notice_issued(old.status) then
    for added in select * from public.add_named_people(new) loop
      perform public.add_case_log(new.id,
        (select name from public.profiles where id = added)
          || ' joined the case chat (named in the report)', null, 'staff');
      perform public.notify(added, new.id, 'Added to a case',
        'You were named in ' || new.code || '. You can now read and write in its case chat.',
        'messages');
    end loop;
  end if;
  return new;
end
$$;

drop trigger if exists join_named_people_on_notice on public.cases;
create trigger join_named_people_on_notice after update of status on public.cases
  for each row execute function public.join_named_people_on_notice();

-- Cases whose notice was already issued: add the people named in them now, quietly.
select count(*) from public.cases c, lateral public.add_named_people(c)
where public.notice_issued(c.status);

revoke execute on function public.chat_perm(text, boolean), public.add_named_people(public.cases),
  public.join_named_people_on_notice()
  from public, anon, authenticated;
