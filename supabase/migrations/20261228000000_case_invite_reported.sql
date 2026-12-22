-- Revision #11: the reported employee could be invited to a case before the Notice to Explain.
-- They could join, but a case stays hidden from the reported employee until the NTE is issued,
-- so the case opened as "This case does not exist or you do not have access to it."
-- Now HR is told why before the invitation is sent, and an invitation that was already sent
-- explains itself when it is accepted.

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
  if t.id = c.accused_id and not public.notice_issued(c.status) then
    raise exception '% is the reported employee. They can join the case once the Notice to Explain is issued.', t.name;
  end if;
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
  if c.accused_id = me and not public.notice_issued(c.status) then
    raise exception 'You can open this case once HR issues the Notice to Explain.';
  end if;
  update public.case_invites set accepted_at = now() where id = inv.id and accepted_at is null;
  insert into public.case_participants (case_id, user_id) values (c.id, me)
  on conflict do nothing;
  perform public.touch_case(c.id);
  perform public.add_case_log(c.id,
    (select name from public.profiles where id = me) || ' joined the case', me, 'staff');
  return jsonb_build_object('caseId', c.id);
end
$function$;
