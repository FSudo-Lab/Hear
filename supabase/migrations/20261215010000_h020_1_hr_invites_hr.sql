-- H-020.1: HR can invite HR as well as Employees (QA revision). The System
-- Admin still invites HR and Employees. Only HR can give the Approver
-- privilege with an invitation. Same signature as H-020, so existing grants
-- stay in place.

create or replace function public.invite_user(p_name text, p_email text, p_role public.hear_role,
                                   p_department_id uuid, p_give_approver boolean default false)
returns public.invitations
language plpgsql security definer set search_path = '' as $$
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
  if exists (select 1 from public.invitations where email = em and accepted_at is null) then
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
$$;
