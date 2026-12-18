-- =============================================================================
-- Demo login accounts for a DEVELOPMENT Supabase project (H-019)
--
-- Creates the same 8 accounts as demo mode, all with the password  hear1234 .
-- That password is public (it is in this repository), so NEVER run this on a
-- production project.
--
-- Run it in the Supabase SQL Editor after all the migrations. It is safe to
-- run more than once: accounts whose email already exists are left alone.
--
-- To remove these accounts later:
--   delete from auth.users where email like '%@demo.com';
-- =============================================================================

do $$
declare
  acct record;
  uid uuid;
  v_token text;
begin
  for acct in
    select * from (values
      -- email,                name,               role,       position,             Approver privilege
      ('admin@demo.com',       'Alex Admin',       'admin',    'Director',           false),
      ('hr@demo.com',          'Hannah Reyes',     'hr',       'HR Officer',         false),
      ('hr2@demo.com',         'Ramon Dela Cruz',  'hr',       'HR Officer',         false),
      ('ethan@demo.com',       'Ethan Cruz',       'employee', 'Senior Associate',   false),
      ('mia@demo.com',         'Mia Santos',       'employee', 'Associate',          false),
      ('leo@demo.com',         'Leo Garcia',       'employee', 'Supervisor',         false),
      ('approver@demo.com',    'Paula Lim',        'employee', 'Manager',            true),
      ('approver2@demo.com',   'Dante Villanueva', 'employee', 'Compliance Officer', true)
    ) as t (email, name, role, position, approver)
  loop
    if exists (select 1 from auth.users u where lower(u.email) = acct.email) then
      raise notice 'skipped % (already exists)', acct.email;
      continue;
    end if;

    uid := gen_random_uuid();

    -- Sign-up is invite-only (H-028.1). Invitations cannot be for System Admin, so every
    -- account is invited as Employee and gets its demo role below.
    insert into public.invitations (email, name, role)
    values (acct.email, acct.name, 'employee')
    returning token into v_token;

    -- The auth user, already confirmed so it can sign in at once. Empty strings
    -- (not NULL) in the token columns are what Supabase Auth expects.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new
    ) values (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
      acct.email, extensions.crypt('hear1234', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('name', acct.name, 'invite_token', v_token), now(), now(),
      '', '', '', ''
    );

    -- The email sign-in identity Supabase Auth looks up at sign-in.
    insert into auth.identities (
      id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(), uid, uid::text, 'email',
      jsonb_build_object('sub', uid::text, 'email', acct.email, 'email_verified', true),
      now(), now(), now()
    );

    -- handle_new_user() made an Employee profile; give it its demo role.
    -- (The SQL Editor runs without a signed-in user, so the profile guard allows this.)
    update public.profiles p set
      role = acct.role::public.hear_role,
      position = acct.position,
      -- Approvers keep the APR- codes they had in demo mode.
      user_code = case when acct.approver then public.next_user_code('approver')
                       when acct.role = 'employee' then p.user_code
                       else public.next_user_code(acct.role::public.hear_role) end,
      approver_number = case when acct.approver then public.next_approver_number() end,
      approver_tagged = acct.approver,
      -- Like demo mode, these accounts start with the current terms accepted.
      terms_accepted_version = (select max(version) from public.terms_versions),
      terms_accepted_at = now()
    where p.id = uid;

    raise notice 'created % as %', acct.email,
      acct.role || case when acct.approver then ' with the Approver privilege' else '' end;
  end loop;
end
$$;

-- What was created:
select user_code, name, email, role, approver_tagged as approver, approver_number
from public.profiles
where email like '%@demo.com'
order by role, user_code;
