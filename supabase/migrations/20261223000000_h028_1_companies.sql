-- H-028.1 Multi-company foundation.
--
-- Adds companies, puts every existing row into one company, and makes the identity checks
-- company-aware. Users notice nothing else in this stage: H-028.2 limits every rule and function
-- to the caller's company, and until H-028.4 the database refuses a second company.
--
-- Runs as one transaction: if any step fails, nothing changes.
-- Before running it on the shared project, export the data (the Free plan has no automatic backups).

begin;

create type public.company_status as enum ('active', 'suspended');

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  code text not null unique check (code ~ '^[A-Z0-9]{2,8}$'),
  logo_url text,
  status public.company_status not null default 'active',
  created_at timestamptz not null default now()
);

-- The company that holds all existing data. Change the name and code here before running.
insert into public.companies (name, code) values ('FSudo Lab', 'FSUDO');

-- Until H-028.4 (Super Admin) there is exactly one company.
create function public.guard_single_company() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.companies) then
    raise exception 'Only one company is allowed until H-028.4.';
  end if;
  return new;
end
$$;
create trigger companies_single before insert on public.companies
  for each row execute function public.guard_single_company();

alter table public.companies enable row level security;
revoke all on public.companies from anon, authenticated;

-- company_id on every table that holds one company's data: add, fill, require, index.
do $$
declare
  t text;
  first_company uuid := (select id from public.companies);
begin
  foreach t in array array[
    'locations', 'departments', 'categories', 'sources', 'positions', 'profiles',
    'profile_signatures', 'invitations', 'company_settings', 'audit_log', 'coc_versions',
    'coc_draft', 'cases', 'case_participants', 'case_documents', 'case_evidence', 'case_messages',
    'case_log', 'notifications', 'terms_versions', 'case_invites'
  ] loop
    execute format(
      'alter table public.%I add column company_id uuid references public.companies (id) on delete restrict', t);
    execute format('update public.%I set company_id = %L', t, first_company);
    execute format('alter table public.%I alter column company_id set not null', t);
    execute format('create index %I on public.%I (company_id)', t || '_company_id', t);
  end loop;
end
$$;

-- The signed-in person's company, or null when their account is inactive or the company is suspended.
create function public.my_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.company_id
  from public.profiles p
  join public.companies c on c.id = p.company_id
  where p.id = auth.uid() and p.active and c.status = 'active'
$$;

-- Default for company_id. Rows written with no signed-in user (SQL Editor, seed files, sign-up)
-- get the only company. H-028.2 replaces this with my_company_id() alone.
create function public.default_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.my_company_id(),
    (select c.id from public.companies c where (select count(*) from public.companies) = 1)
  )
$$;

-- People in a suspended company are treated as signed out by every existing check.
create or replace function public.my_role() returns public.hear_role
language sql stable security definer set search_path = '' as $$
  select p.role
  from public.profiles p
  join public.companies c on c.id = p.company_id
  where p.id = auth.uid() and p.active and c.status = 'active'
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_company_id() is not null
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'locations', 'departments', 'categories', 'sources', 'positions', 'profiles',
    'profile_signatures', 'invitations', 'company_settings', 'audit_log', 'coc_versions',
    'coc_draft', 'cases', 'case_participants', 'case_documents', 'case_evidence', 'case_messages',
    'case_log', 'notifications', 'terms_versions', 'case_invites'
  ] loop
    execute format(
      'alter table public.%I alter column company_id set default public.default_company_id()', t);
  end loop;
end
$$;

-- People read only their own company's row.
create policy companies_read_own on public.companies
  for select to authenticated using (id = public.my_company_id());
grant select on public.companies to authenticated;

revoke execute on function public.my_company_id(), public.default_company_id(),
  public.guard_single_company() from public, anon;
grant execute on function public.my_company_id(), public.default_company_id() to authenticated;

-- Sign-up is invite-only: the invitation decides the role and the company (H-028).
-- Same as the H-020 version otherwise.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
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
    public.next_user_code(v_role),
    v_name,
    lower(new.email),
    v_role,
    inv.department_id,
    case v_role when 'hr' then 'HR Officer' else 'Associate' end,
    case when v_approver then public.next_approver_number() end,
    v_approver
  );

  insert into public.audit_log (company_id, actor_id, action)
  values (inv.company_id, new.id, v_name || ' created an account from an invitation' ||
                  case when v_approver then ' with the Approver privilege' else '' end);
  return new;
end
$$;

-- company_id is set by the server: a signed-in user cannot choose it or change it later.
-- The SQL Editor (no signed-in user) may still set it, for setting up companies.
create function public.guard_company_id() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if tg_op = 'UPDATE' then
    if new.company_id is distinct from old.company_id then
      raise exception 'The company of a record cannot be changed.';
    end if;
  elsif auth.uid() is not null and new.company_id is distinct from public.default_company_id() then
    raise exception 'The company is set by the server.';
  end if;
  return new;
end
$fn$;
revoke execute on function public.guard_company_id() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'locations', 'departments', 'categories', 'sources', 'positions', 'profiles',
    'profile_signatures', 'invitations', 'company_settings', 'audit_log', 'coc_versions',
    'coc_draft', 'cases', 'case_participants', 'case_documents', 'case_evidence', 'case_messages',
    'case_log', 'notifications', 'terms_versions', 'case_invites'
  ] loop
    execute format(
      'create trigger %I before insert or update of company_id on public.%I
         for each row execute function public.guard_company_id()', t || '_guard_company', t);
  end loop;
end
$$;

commit;
