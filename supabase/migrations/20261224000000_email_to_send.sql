-- App emails are sent by the send-email Edge Function (supabase/functions/send-email), which
-- holds the Apps Script URL as a Supabase secret, so no clone or host needs it in .env.
-- The function calls this as the signed-in user: it returns who the email goes to only when
-- that user may send it, and the recipient comes from the database, never from the browser.
--
-- p_kind 'account': HR or the System Admin, for an account in their company that still has
--   its temporary password (p_ref = the account's email).
-- p_kind 'case': someone who may manage the case's participants, for a pending invitation
--   (p_ref = the invitation token).
-- p_kind 'reported': the reporter, to tell the reported employee (p_ref = the case code).
--
-- Runs after 20261223000000_h028_1_companies.sql. Safe to run more than once.
create or replace function public.email_to_send(p_kind text, p_ref text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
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
    where token = ref and accepted_at is null and removed_at is null;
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
$$;

revoke execute on function public.email_to_send(text, text) from public, anon;
grant execute on function public.email_to_send(text, text) to authenticated;
