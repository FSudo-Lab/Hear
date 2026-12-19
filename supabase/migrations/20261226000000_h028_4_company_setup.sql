-- H-028.4 (first part): more than one company.
--
-- H-028.2 separated the companies, so the "only one company" block can go. Companies and their
-- first accounts are created in the SQL Editor only, with setup_company() and
-- setup_company_account(): see "Adding a company" in supabase/README.md. The app has no way to
-- call them. The Super Admin screens are still to come.
--
-- Also fixes what stops working once there are two companies:
--   * maintenance mode covers the whole site, so only the first company's (FSudo's) System
--     Admin may switch it, not every company's;
--   * people who are not signed in see the first company's Terms instead of none.
--
-- Changes no existing row. Runs as one transaction: if any step fails, nothing changes.
-- Runs after 20261225000000_h028_2_separation.sql.

begin;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and policyname = 'own company') then
    raise exception 'Run 20261225000000_h028_2_separation.sql first: companies are not separated yet.';
  end if;
end
$$;

-- Companies are added in the SQL Editor (no signed-in user), never from the app.
create or replace function public.guard_single_company() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null then
    raise exception 'Companies are added by the FSudo team.';
  end if;
  return new;
end
$$;
revoke execute on function public.guard_single_company() from public, anon, authenticated;

-- The first company runs the site (FSudo Lab on the shared project).
create function public.first_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.companies order by created_at, id limit 1
$$;

-- Same as H-033.1, plus the first-company check.
create or replace function public.set_site_maintenance(
  p_enabled boolean, p_message text default null, p_expected_end_at timestamptz default null)
returns public.site_maintenance
language plpgsql security definer set search_path = '' as $$
declare
  actor public.profiles;
  result public.site_maintenance;
begin
  if not public.is_admin() then
    raise exception 'Only the System Admin can manage maintenance mode.';
  end if;
  if public.my_company_id() is distinct from public.first_company_id() then
    raise exception 'Maintenance mode covers every company. Ask the FSudo team to change it.';
  end if;
  if p_message is not null and length(trim(p_message)) > 500 then
    raise exception 'Keep the maintenance message to 500 characters or fewer.';
  end if;
  if p_enabled and p_expected_end_at is not null and p_expected_end_at <= now() then
    raise exception 'Choose a future date and time for the expected end.';
  end if;
  select * into actor from public.profiles where id = auth.uid() and active;
  update public.site_maintenance
  set enabled = p_enabled,
      message = case when p_enabled then nullif(trim(p_message), '') else null end,
      expected_end_at = case when p_enabled then p_expected_end_at else null end,
      changed_at = now(),
      changed_by_label = actor.name
  where id
  returning * into result;
  insert into public.audit_log (actor_id, action, personal)
  values (
    actor.id,
    case when p_enabled then 'Turned on maintenance mode' else 'Turned off maintenance mode' end,
    false
  );
  return result;
end
$$;

-- Same as H-028.2, except for people who are not signed in.
create or replace function public.get_terms()
returns table (version integer, sections jsonb, published_at timestamptz, published_by_label text)
language sql stable security definer set search_path = '' as $$
  select t.version, t.sections, t.published_at, coalesce(p.name, 'Hear')
  from public.terms_versions t
  left join public.profiles p on p.id = t.published_by
  where t.company_id = case when auth.uid() is null then public.first_company_id()
                            else public.my_company_id() end
    and public.maintenance_access_allowed()
  order by t.version desc
  limit 1
$$;

-- A new company, ready to use: settings, the first company's current Terms, and its active
-- categories, sources of knowledge and positions to start from. Its own HR adds locations,
-- departments and the Code of Conduct.
create function public.setup_company(p_name text, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  src uuid := public.first_company_id();
  co uuid;
begin
  insert into public.companies (name, code) values (trim(p_name), upper(trim(p_code)))
  returning id into co;
  insert into public.company_settings (company_id) values (co);
  insert into public.terms_versions (company_id, version, sections)
  select co, 1, t.sections from public.terms_versions t
  where t.company_id = src order by t.version desc limit 1;
  insert into public.categories (company_id, name, subcategories)
  select co, c.name, c.subcategories from public.categories c where c.company_id = src and c.active;
  insert into public.sources (company_id, name)
  select co, s.name from public.sources s where s.company_id = src and s.active;
  insert into public.positions (company_id, name)
  select co, p.name from public.positions p where p.company_id = src and p.active;
  insert into public.audit_log (company_id, action) values (co, 'Company created');
  return co;
end
$$;

-- An account in a company, with a one-time password to hand over. The person must choose
-- their own password at the first sign-in. Returns the temporary password.
create function public.setup_company_account(
  p_code text, p_name text, p_email text, p_role public.hear_role default 'admin')
returns text
language plpgsql security definer set search_path = '' as $$
declare
  co uuid := (select id from public.companies where code = upper(trim(p_code)));
  em text := lower(trim(p_email));
  nm text := trim(p_name);
  temp text := 'Hear-' || public.rand_code(12);
  uid uuid := gen_random_uuid();
  v_token text;
begin
  if co is null then raise exception 'There is no company with the code %.', p_code; end if;
  if p_role not in ('admin', 'hr', 'employee') then raise exception 'Choose admin, hr or employee.'; end if;
  if length(nm) < 2 then raise exception 'Enter the person''s full name.'; end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then raise exception '% is not a valid email address.', p_email; end if;
  if exists (select 1 from auth.users where lower(email) = em) then
    raise exception '% already has an account. One email is one account in one company.', em;
  end if;

  -- An invitation cannot be for System Admin, so that role is set below.
  insert into public.invitations (company_id, email, name, role)
  values (co, em, nm, case when p_role = 'admin' then 'employee'::public.hear_role else p_role end)
  returning token into v_token;

  -- The auth user, like create_account(): handle_new_user() makes the profile.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
    em, extensions.crypt(temp, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', nm, 'invite_token', v_token), now(), now(),
    '', '', '', ''
  );
  insert into auth.identities (
    id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), uid, uid::text, 'email',
    jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true),
    null, now(), now()
  );
  update public.profiles p set
    must_change_password = true,
    role = p_role,
    position = case when p_role = 'admin' then 'System Admin' else p.position end,
    user_code = case when p_role = 'admin' then public.next_user_code('admin', co) else p.user_code end
  where p.id = uid;
  return temp;
end
$$;

-- SQL Editor only: nobody can call these through the app or the API.
revoke execute on function public.first_company_id(), public.setup_company(text, text),
  public.setup_company_account(text, text, text, public.hear_role)
  from public, anon, authenticated, service_role;

commit;
