-- =============================================================================
-- H-020: Approver as an account privilege
--
-- Run after the two H-019 migrations.
-- Approver stops being an account type. Account types are System Admin, HR and
-- Employee; Employee and HR accounts can hold the Approver privilege
-- (profiles.approver_tagged), which only HR switches. Approver numbers are
-- assigned the first time and kept when the privilege is turned off.
-- Approvers see only the cases they were chosen to approve.
--
-- Postgres cannot drop an enum value in place, so 'approver' stays in
-- hear_role but no row may use it any more (checks below).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Data: approver accounts become Employee accounts with the privilege on.
-- User codes (APR-0001…), numbers, cases and history stay as they are.
-- ---------------------------------------------------------------------------
alter table public.invitations
  add column give_approver boolean not null default false;

-- Direct data fix: the profile guard allows it because no user is signed in here.
update public.profiles
set role = 'employee', approver_tagged = true
where role = 'approver';

-- The H-012.2 tag becomes the privilege. An approver number alone meant "tagged".
update public.profiles
set approver_tagged = true
where role <> 'admin' and approver_number is not null and not approver_tagged;

update public.profiles set approver_tagged = false where role = 'admin' and approver_tagged;

update public.invitations
set role = 'employee', give_approver = true
where role = 'approver';

alter table public.profiles
  add constraint profiles_no_approver_role check (role <> 'approver'),
  add constraint profiles_admin_not_approver check (role <> 'admin' or not approver_tagged);
alter table public.invitations
  add constraint invitations_no_approver_role check (role <> 'approver');

-- ---------------------------------------------------------------------------
-- Visibility: approvers see the cases they were chosen for, nothing more.
-- (Before, an 'approver' account could open every case.)
-- ---------------------------------------------------------------------------
create or replace function public.is_tagged_approver() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and p.role <> 'admin' and p.approver_tagged
  )
$$;

create or replace function public.can_view_case(p_case_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and public.is_active_user() and (
      c.reporter_id = auth.uid()
      or (
        auth.uid() <> c.accused_id and not (auth.uid() = any (c.involved_ids)) and (
          public.is_hr() or c.approver_id = auth.uid()
        )
      )
      or exists (
        select 1 from public.case_participants cp
        where cp.case_id = c.id and cp.user_id = auth.uid()
      )
    )
  )
$$;

create or replace function public.is_case_staff(p_case_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and public.is_active_user()
      and auth.uid() <> c.reporter_id and auth.uid() <> c.accused_id
      and not (auth.uid() = any (c.involved_ids))
      and (public.is_hr() or c.approver_id = auth.uid())
  )
$$;

-- ---------------------------------------------------------------------------
-- Sign-up: the account type comes from the invitation; the invitation may
-- also give the privilege.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invitations;
  v_name text := trim(coalesce(new.raw_user_meta_data ->> 'name', ''));
  v_token text := nullif(new.raw_user_meta_data ->> 'invite_token', '');
  v_role public.hear_role := 'employee';
  v_approver boolean := false;
begin
  if v_token is not null then
    select * into inv from public.invitations
    where token = v_token and accepted_at is null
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
  end if;

  if length(v_name) < 2 then
    v_name := coalesce(nullif(trim(inv.name), ''), split_part(new.email, '@', 1));
  end if;
  if length(v_name) < 2 then
    v_name := 'New user';
  end if;

  insert into public.profiles (id, user_code, name, email, role, department_id, position,
                               approver_number, approver_tagged)
  values (
    new.id,
    public.next_user_code(v_role),
    v_name,
    lower(new.email),
    v_role,
    inv.department_id,
    case v_role when 'hr' then 'HR Officer' else 'Associate' end,
    case when v_approver then public.next_approver_number() end,
    v_approver
  );

  insert into public.audit_log (actor_id, action)
  values (new.id, v_name || ' created an account' ||
                  case when inv.id is not null then ' from an invitation' else '' end ||
                  case when v_approver then ' with the Approver privilege' else '' end);
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- Who may change the privilege, and the audit line for every change.
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor public.hear_role := public.my_role();
  self boolean := new.id = auth.uid();
begin
  -- Service role / SQL editor (no signed-in user) may change anything.
  if auth.uid() is null then return new; end if;

  if new.id <> old.id or new.user_code <> old.user_code or new.email <> old.email
     or new.created_at <> old.created_at then
    raise exception 'These account fields cannot be changed.';
  end if;

  if new.role <> old.role then
    raise exception 'Roles change only through invitations.';
  end if;

  if (new.approver_number is distinct from old.approver_number
      or new.approver_tagged <> old.approver_tagged) and actor <> 'hr' then
    raise exception 'Only HR can change the Approver privilege.';
  end if;
  -- The number is assigned once and kept: it can be set, never changed or cleared.
  if old.approver_number is not null and new.approver_number is distinct from old.approver_number then
    raise exception 'Approver numbers stay the same once assigned.';
  end if;
  if new.approver_tagged and new.role = 'admin' then
    raise exception 'System Admin accounts cannot be approvers.';
  end if;
  if new.approver_tagged and not old.approver_tagged and not new.active then
    raise exception 'Reactivate this account before changing the Approver privilege.';
  end if;

  -- HR may only switch the privilege on other HR users, not edit their details.
  if actor = 'hr' and not self and old.role = 'hr' and (
       new.name <> old.name or new.position <> old.position
       or new.department_id is distinct from old.department_id or new.active <> old.active) then
    raise exception 'You cannot edit this account.';
  end if;

  if new.active <> old.active then
    if self then raise exception 'You cannot deactivate your own account.'; end if;
    if not (actor = 'admin' or (actor = 'hr' and old.role = 'employee')) then
      raise exception 'You cannot edit this account.';
    end if;
  end if;

  if new.notification_prefs <> old.notification_prefs and not self then
    raise exception 'Only the account owner can change notification preferences.';
  end if;
  return new;
end
$$;

-- Turning the privilege on hands out the next number the first time.
create function public.assign_approver_number() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.approver_tagged and new.approver_number is null then
    new.approver_number := public.next_approver_number();
  end if;
  return new;
end
$$;

-- Runs after the guard (triggers fire in name order: profiles_guard_* < profiles_zz_*).
create trigger profiles_zz_assign_approver_number
  before update of approver_tagged on public.profiles
  for each row execute function public.assign_approver_number();

create function public.audit_approver_privilege() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (actor_id, action)
  values (auth.uid(),
          'Turned ' || case when new.approver_tagged then 'on' else 'off' end ||
          ' the Approver privilege for ' || new.name || ' (' || new.user_code || ')' ||
          case when new.approver_tagged then ' as Approver ' || new.approver_number else '' end);
  return new;
end
$$;

create trigger profiles_audit_approver_privilege
  after update of approver_tagged on public.profiles
  for each row when (old.approver_tagged is distinct from new.approver_tagged)
  execute function public.audit_approver_privilege();

-- ---------------------------------------------------------------------------
-- Invitations: HR invites employees and may give the privilege; the System
-- Admin invites HR and employees.
-- ---------------------------------------------------------------------------
drop function public.invite_user(text, text, public.hear_role, uuid);

create function public.invite_user(p_name text, p_email text, p_role public.hear_role,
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
  elsif actor = 'hr' and p_role <> 'employee' then
    raise exception 'HR can invite employees only.';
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

drop function public.get_invitation(text);

create function public.get_invitation(p_token text)
returns table (id uuid, email text, name text, role public.hear_role, give_approver boolean,
               token text, invited_by_label text, created_at timestamptz, accepted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.email, i.name, i.role, i.give_approver, i.token,
         coalesce(p.name, '—'), i.created_at, i.accepted_at
  from public.invitations i
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token and i.accepted_at is null
$$;

revoke execute on function public.invite_user(text, text, public.hear_role, uuid, boolean),
  public.get_invitation(text), public.assign_approver_number(),
  public.audit_approver_privilege() from public, anon;
grant execute on function public.get_invitation(text) to anon, authenticated;
grant execute on function public.invite_user(text, text, public.hear_role, uuid, boolean)
  to authenticated;
revoke execute on function public.assign_approver_number(), public.audit_approver_privilege()
  from authenticated;

-- ---------------------------------------------------------------------------
-- RPCs for the Accounts page and HR Settings → Approvers.
-- ---------------------------------------------------------------------------

-- People a reporter can choose as approver. Reporters cannot read other
-- profiles, so this returns only the public card fields.
create function public.list_approvers()
returns table (id uuid, user_code text, name text, role public.hear_role, department text,
               "position" text, approver_number integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.user_code, p.name, p.role, d.name, p.position, p.approver_number
  from public.profiles p
  left join public.departments d on d.id = p.department_id
  where public.is_active_user() and p.active and p.role <> 'admin' and p.approver_tagged
  order by p.approver_number
$$;

-- Reports and notices waiting on this person, for the warning before removal.
create function public.count_pending_approvals(p_user uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_hr() then
    raise exception 'Only HR can change the Approver privilege.';
  end if;
  return (select count(*) from public.cases c
          where c.approver_id = p_user and c.status = 'pending_approval')
       + (select count(*) from public.case_documents d
          join public.cases c on c.id = d.case_id
          where c.approver_id = p_user and d.status = 'pending_approval');
end
$$;

-- Turns the privilege on or off with readable errors. The profile triggers
-- assign the number and write the audit line.
create function public.set_approver_privilege(p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  target public.profiles;
begin
  if not public.is_hr() then
    raise exception 'Only HR can change the Approver privilege.';
  end if;
  select * into target from public.profiles where id = p_user for update;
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
$$;

-- Audit line when the System Admin or HR edits, deactivates or reactivates
-- someone else's account (the demo backend writes the same lines).
create function public.audit_account_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or auth.uid() = new.id then return new; end if;
  if new.active <> old.active then
    insert into public.audit_log (actor_id, action)
    values (auth.uid(), case when new.active then 'Reactivated ' else 'Deactivated ' end ||
                        new.name || ' (' || new.user_code || ')');
  elsif new.name <> old.name or new.position <> old.position
        or new.department_id is distinct from old.department_id then
    insert into public.audit_log (actor_id, action)
    values (auth.uid(), 'Edited ' || new.name || ' (' || new.user_code || ')');
  end if;
  return new;
end
$$;

create trigger profiles_audit_account_edit
  after update of name, position, department_id, active on public.profiles
  for each row execute function public.audit_account_edit();

revoke execute on function public.list_approvers(), public.count_pending_approvals(uuid),
  public.set_approver_privilege(uuid, boolean), public.audit_account_edit() from public, anon;
grant execute on function public.list_approvers(), public.count_pending_approvals(uuid),
  public.set_approver_privilege(uuid, boolean) to authenticated;
revoke execute on function public.audit_account_edit() from authenticated;
