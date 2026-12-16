-- =============================================================================
-- H-019 · Supabase foundation and auth
--
-- Everything Hear stores, in one organisation, with row-level security (RLS) on
-- every table. Sign-in uses Supabase Auth; a profile row is made for each new
-- auth user, and the role comes only from an invitation (never from the
-- client).
--
-- Access in this migration is deliberately strict. Tables for features that
-- are still on the demo backend (cases, documents, chat, evidence …) can be
-- read only by the people who may see them, and are written only through
-- functions added in the ticket that moves each feature over. The accused
-- cannot read case rows directly: what they may see is decided per field and
-- will be served through functions in the cases ticket.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.hear_role as enum ('admin', 'hr', 'employee', 'approver');
create type public.case_status as enum (
  'pending_approval', 'rejected', 'investigation', 'nte_review',
  'nte_issued', 'explanation_received', 'nod_review', 'closed'
);
create type public.severity as enum ('low', 'medium', 'high', 'critical');
create type public.doc_kind as enum ('nte', 'explanation', 'nod');
create type public.doc_status as enum ('draft', 'pending_approval', 'approved', 'rejected', 'submitted');
create type public.chat_channel as enum ('group', 'private');
create type public.log_audience as enum ('all', 'staff', 'reporter', 'accused');
create type public.name_visibility as enum ('hidden', 'shown');

-- ---------------------------------------------------------------------------
-- Reference data
-- ---------------------------------------------------------------------------
create table public.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations (id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (location_id, name)
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 120),
  subcategories text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.sources (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.positions (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  user_code text not null unique,
  name text not null check (length(trim(name)) >= 2),
  email text not null unique,
  role public.hear_role not null default 'employee',
  department_id uuid references public.departments (id) on delete set null,
  position text not null default 'Associate',
  approver_number integer unique,
  approver_tagged boolean not null default false,
  active boolean not null default true,
  notification_prefs jsonb not null default
    '{"newReports":true,"statusChanges":true,"approvals":true,"messages":true,"email":false}'::jsonb,
  created_at timestamptz not null default now()
);

-- The saved eSignature, readable only by its owner.
create table public.profile_signatures (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  data_url text not null check (
    data_url ~ '^data:image/(png|jpeg);base64,' and length(data_url) <= 2800000
  ),
  updated_at timestamptz not null default now()
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(trim(email)) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  name text not null default '',
  role public.hear_role not null check (role <> 'admin'),
  department_id uuid references public.departments (id) on delete set null,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create unique index invitations_one_pending_per_email
  on public.invitations (email) where accepted_at is null;

create table public.company_settings (
  id boolean primary key default true check (id),
  reporter_name_visibility public.name_visibility not null default 'hidden',
  updated_at timestamptz not null default now()
);
insert into public.company_settings default values;

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  -- Personal activity (password change, profile edits) vs. admin audit entries.
  personal boolean not null default false
);
create index audit_log_at on public.audit_log (at desc);

-- ---------------------------------------------------------------------------
-- Code of Conduct
-- ---------------------------------------------------------------------------
create table public.coc_versions (
  version integer primary key,
  sections jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid references public.profiles (id) on delete set null
);

create table public.coc_draft (
  id boolean primary key default true check (id),
  sections jsonb not null default '[]'::jsonb,
  based_on_version integer references public.coc_versions (version),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  source jsonb
);

-- ---------------------------------------------------------------------------
-- Cases
-- ---------------------------------------------------------------------------
create sequence public.case_code_seq;

create table public.cases (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  tracking_token_hash text not null,
  reporter_id uuid not null references public.profiles (id),
  accused_id uuid not null references public.profiles (id),
  involved_ids uuid[] not null default '{}',
  people jsonb not null default '[]'::jsonb,
  category_id uuid references public.categories (id),
  category_other text not null default '',
  subcategory text not null,
  subcategory_other text not null default '',
  severity public.severity not null,
  source_id uuid references public.sources (id),
  source_other text not null default '',
  incident_date_from date not null,
  incident_date_to date,
  location_id uuid references public.locations (id),
  department_id uuid references public.departments (id),
  department_other text not null default '',
  description text not null check (length(description) between 50 and 3000),
  approver_id uuid not null references public.profiles (id),
  assigned_hr_id uuid references public.profiles (id),
  status public.case_status not null default 'pending_approval',
  nte_due_at timestamptz,
  explanation_lapsed boolean not null default false,
  resolution_summary text,
  reporter_name_visibility public.name_visibility not null default 'hidden',
  policy jsonb,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
create index cases_reporter on public.cases (reporter_id);
create index cases_accused on public.cases (accused_id);
create index cases_approver on public.cases (approver_id);

create table public.case_participants (
  case_id uuid not null references public.cases (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (case_id, user_id)
);

create table public.case_documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  kind public.doc_kind not null,
  version integer not null,
  status public.doc_status not null default 'draft',
  fields jsonb not null default '{}'::jsonb,
  author_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  signature jsonb,
  approval jsonb,
  ai_assisted boolean not null default false,
  unique (case_id, kind, version)
);

create table public.case_evidence (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  file_name text not null,
  mime text not null,
  size bigint not null default 0,
  -- Path in the private "evidence" storage bucket; null for links.
  storage_path text,
  url text,
  uploader_id uuid references public.profiles (id) on delete set null,
  uploaded_at timestamptz not null default now(),
  check ((storage_path is null) <> (url is null))
);

create table public.case_messages (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  channel public.chat_channel not null,
  sender_id uuid references public.profiles (id) on delete set null,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index case_messages_case on public.case_messages (case_id, channel, created_at);

create table public.case_log (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases (id) on delete cascade,
  at timestamptz not null default now(),
  action text not null,
  actor_id uuid references public.profiles (id) on delete set null,
  audience public.log_audience not null default 'staff',
  public_label text
);
create index case_log_case on public.case_log (case_id, at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  case_id uuid references public.cases (id) on delete cascade,
  title text not null,
  body text not null default '',
  created_at timestamptz not null default now(),
  read boolean not null default false
);
create index notifications_user on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper functions (security definer: they read profiles without RLS loops)
-- ---------------------------------------------------------------------------
create function public.my_role() returns public.hear_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active
$$;

create function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active)
$$;

create function public.is_hr() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'hr', false)
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

create function public.is_tagged_approver() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and p.role = 'approver'
      and (p.approver_tagged or p.approver_number is not null)
  )
$$;

-- Who may open a case, matching the demo backend's relationOf(), except the
-- accused: their access is served field by field in the cases ticket.
create function public.can_view_case(p_case_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and public.is_active_user() and (
      c.reporter_id = auth.uid()
      or (
        auth.uid() <> c.accused_id and not (auth.uid() = any (c.involved_ids)) and (
          public.is_hr()
          or c.approver_id = auth.uid()
          or public.is_tagged_approver()
        )
      )
      or exists (
        select 1 from public.case_participants cp
        where cp.case_id = c.id and cp.user_id = auth.uid()
      )
    )
  )
$$;

-- Staff on a case: HR or approvers who are not themselves part of it.
create function public.is_case_staff(p_case_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cases c
    where c.id = p_case_id and public.is_active_user()
      and auth.uid() <> c.reporter_id and auth.uid() <> c.accused_id
      and not (auth.uid() = any (c.involved_ids))
      and (public.is_hr() or c.approver_id = auth.uid() or public.is_tagged_approver())
  )
$$;

create function public.next_user_code(p_role public.hear_role) returns text
language plpgsql security definer set search_path = '' as $$
declare
  prefix text := case p_role when 'admin' then 'ADM' when 'hr' then 'HR'
                             when 'employee' then 'EMP' else 'APR' end;
  n integer;
begin
  -- Serialise code assignment so two sign-ups never get the same number.
  perform pg_advisory_xact_lock(hashtext('hear_user_code_' || prefix));
  select coalesce(max(split_part(user_code, '-', 2)::integer), 0) + 1 into n
  from public.profiles where user_code like prefix || '-%';
  return prefix || '-' || lpad(n::text, 4, '0');
end
$$;

create function public.next_approver_number() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform pg_advisory_xact_lock(hashtext('hear_approver_number'));
  select coalesce(max(approver_number), 0) + 1 into n from public.profiles;
  return n;
end
$$;

create function public.write_audit(p_action text, p_personal boolean default false)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, personal) values (auth.uid(), p_action, p_personal)
$$;

-- ---------------------------------------------------------------------------
-- New auth user → profile. The role comes only from a valid invitation.
-- ---------------------------------------------------------------------------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invitations;
  v_name text := trim(coalesce(new.raw_user_meta_data ->> 'name', ''));
  v_token text := nullif(new.raw_user_meta_data ->> 'invite_token', '');
  v_role public.hear_role := 'employee';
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
    case v_role when 'hr' then 'HR Officer' when 'approver' then 'Approver' else 'Associate' end,
    case when v_role = 'approver' then public.next_approver_number() end,
    v_role = 'approver'
  );

  insert into public.audit_log (actor_id, action)
  values (new.id, v_name || ' created an account' ||
                  case when inv.id is not null then ' from an invitation' else '' end);
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep the profile email in step when a user changes it in Supabase Auth.
create function public.sync_auth_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.sync_auth_email();

-- Who may change which profile fields. RLS decides which rows; this decides columns.
create function public.guard_profile_update() returns trigger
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
    raise exception 'Only HR can manage approver tags.';
  end if;

  -- HR may only tag other HR users as approvers, not edit their details.
  if actor = 'hr' and not self and old.role = 'hr' and (
       new.name <> old.name or new.position <> old.position
       or new.department_id is distinct from old.department_id or new.active <> old.active) then
    raise exception 'You cannot edit this account.';
  end if;

  if new.active <> old.active then
    if self then raise exception 'You cannot deactivate your own account.'; end if;
    if not (actor = 'admin' or (actor = 'hr' and old.role in ('employee', 'approver'))) then
      raise exception 'You cannot edit this account.';
    end if;
  end if;

  if new.notification_prefs <> old.notification_prefs and not self then
    raise exception 'Only the account owner can change notification preferences.';
  end if;
  return new;
end
$$;

create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

-- ---------------------------------------------------------------------------
-- RPCs used by the app
-- ---------------------------------------------------------------------------

-- Public (anon) lookup of a pending invitation for the sign-up page.
create function public.get_invitation(p_token text)
returns table (id uuid, email text, name text, role public.hear_role, token text,
               invited_by_label text, created_at timestamptz, accepted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.email, i.name, i.role, i.token,
         coalesce(p.name, '—'), i.created_at, i.accepted_at
  from public.invitations i
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token and i.accepted_at is null
$$;

create function public.invite_user(p_name text, p_email text, p_role public.hear_role,
                                   p_department_id uuid)
returns public.invitations
language plpgsql security definer set search_path = '' as $$
declare
  actor public.hear_role := public.my_role();
  em text := lower(trim(p_email));
  inv public.invitations;
begin
  if actor = 'admin' and p_role not in ('hr', 'employee') then
    raise exception 'The System Admin can invite HR and employees only.';
  elsif actor = 'hr' and p_role not in ('employee', 'approver') then
    raise exception 'HR can invite employees and approvers only.';
  elsif actor is null or actor not in ('admin', 'hr') then
    raise exception 'You cannot send invitations.';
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

  insert into public.invitations (email, name, role, department_id, invited_by)
  values (em, trim(coalesce(p_name, '')), p_role, p_department_id, auth.uid())
  returning * into inv;
  perform public.write_audit('Invited ' || em || ' as ' || p_role::text);
  return inv;
end
$$;

-- Records a personal activity line (password change, profile edit) for the signed-in user.
create function public.record_activity(p_action text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_user() then raise exception 'Your session ended. Sign in again to continue.'; end if;
  if p_action not in ('Changed account password', 'Reset account password',
                      'Updated profile details', 'Updated notification preferences',
                      'Updated eSignature', 'Removed eSignature') then
    raise exception 'Unknown activity.';
  end if;
  perform public.write_audit(p_action, true);
end
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.locations enable row level security;
alter table public.departments enable row level security;
alter table public.categories enable row level security;
alter table public.sources enable row level security;
alter table public.positions enable row level security;
alter table public.profiles enable row level security;
alter table public.profile_signatures enable row level security;
alter table public.invitations enable row level security;
alter table public.company_settings enable row level security;
alter table public.audit_log enable row level security;
alter table public.coc_versions enable row level security;
alter table public.coc_draft enable row level security;
alter table public.cases enable row level security;
alter table public.case_participants enable row level security;
alter table public.case_documents enable row level security;
alter table public.case_evidence enable row level security;
alter table public.case_messages enable row level security;
alter table public.case_log enable row level security;
alter table public.notifications enable row level security;

-- Reference data: every signed-in user reads; HR manages locations and
-- departments, the System Admin manages report options.
create policy "read locations" on public.locations for select to authenticated using (public.is_active_user());
create policy "hr writes locations" on public.locations for all to authenticated
  using (public.is_hr()) with check (public.is_hr());
create policy "read departments" on public.departments for select to authenticated using (public.is_active_user());
create policy "hr writes departments" on public.departments for all to authenticated
  using (public.is_hr()) with check (public.is_hr());
create policy "read categories" on public.categories for select to authenticated using (public.is_active_user());
create policy "admin writes categories" on public.categories for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "read sources" on public.sources for select to authenticated using (public.is_active_user());
create policy "admin writes sources" on public.sources for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "read positions" on public.positions for select to authenticated using (public.is_active_user());
create policy "admin writes positions" on public.positions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Profiles hold emails, so full rows are read only by their owner, HR and the
-- System Admin. Other users get directory fields through a function in the
-- people ticket. You edit your own row; HR edits employees and approvers (and
-- tags HR users as approvers); the System Admin edits anyone. Column rules are
-- in guard_profile_update().
create policy "read profiles" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_hr() or public.is_admin());
create policy "update own profile" on public.profiles for update to authenticated
  using (id = auth.uid() and active) with check (id = auth.uid());
create policy "hr updates staff profiles" on public.profiles for update to authenticated
  using (public.is_hr() and role <> 'admin')
  with check (public.is_hr() and role <> 'admin');
create policy "admin updates profiles" on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "own signature" on public.profile_signatures for all to authenticated
  using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());

-- Invitations: read by System Admin and HR; created through invite_user().
create policy "staff read invitations" on public.invitations for select to authenticated
  using (public.is_admin() or public.is_hr());

create policy "read company settings" on public.company_settings for select to authenticated
  using (public.is_active_user());
create policy "admin and hr update company settings" on public.company_settings for update to authenticated
  using (public.is_admin() or public.is_hr()) with check (public.is_admin() or public.is_hr());

-- Audit: the System Admin reads everything; everyone reads their own activity.
create policy "read audit" on public.audit_log for select to authenticated
  using (public.is_admin() or (actor_id = auth.uid() and public.is_active_user()));

-- Code of Conduct: everyone reads published versions; HR owns the draft.
create policy "read coc" on public.coc_versions for select to authenticated using (public.is_active_user());
create policy "hr publishes coc" on public.coc_versions for insert to authenticated with check (public.is_hr());
create policy "hr draft" on public.coc_draft for all to authenticated
  using (public.is_hr()) with check (public.is_hr());

-- Cases and their parts: read-only for the people who may see them. Writes
-- come through functions in the cases ticket.
create policy "read cases" on public.cases for select to authenticated using (public.can_view_case(id));
create policy "read participants" on public.case_participants for select to authenticated
  using (public.can_view_case(case_id));
create policy "read documents" on public.case_documents for select to authenticated
  using (public.is_case_staff(case_id) or (public.can_view_case(case_id) and status in ('approved', 'submitted')));
create policy "read evidence" on public.case_evidence for select to authenticated
  using (public.is_case_staff(case_id)
         or exists (select 1 from public.cases c where c.id = case_id and c.reporter_id = auth.uid()));
create policy "read messages" on public.case_messages for select to authenticated
  using (
    public.can_view_case(case_id) and (
      (channel = 'private' and (public.is_hr() or exists (
        select 1 from public.cases c where c.id = case_id and c.reporter_id = auth.uid())))
      or (channel = 'group' and (public.is_case_staff(case_id) or exists (
        select 1 from public.case_participants cp where cp.case_id = case_messages.case_id
          and cp.user_id = auth.uid())))
    )
  );
create policy "read case log" on public.case_log for select to authenticated
  using (public.can_view_case(case_id) and (audience = 'all' or public.is_case_staff(case_id)
         or (audience = 'reporter' and exists (
           select 1 from public.cases c where c.id = case_id and c.reporter_id = auth.uid()))));

create policy "own notifications" on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy "mark own notifications read" on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Grants: RLS decides rows; anon gets only the invitation lookup.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function public.get_invitation(text) to anon, authenticated;
grant execute on function
  public.my_role(), public.is_active_user(), public.is_hr(), public.is_admin(),
  public.is_tagged_approver(), public.can_view_case(uuid), public.is_case_staff(uuid),
  public.invite_user(text, text, public.hear_role, uuid), public.record_activity(text)
  to authenticated;
-- Internal helpers stay callable only from triggers and other definer functions.
revoke execute on function public.next_user_code(public.hear_role), public.next_approver_number(),
  public.write_audit(text, boolean), public.handle_new_user(), public.sync_auth_email(),
  public.guard_profile_update() from authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private buckets. Object policies come with the evidence and Code of
-- Conduct upload tickets; until then nothing can be read or written.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('evidence', 'evidence', false), ('coc-sources', 'coc-sources', false)
on conflict (id) do nothing;
