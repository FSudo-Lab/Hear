-- H-033.1: site-wide maintenance controls.
create table public.site_maintenance (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  message text check (message is null or length(message) <= 500),
  expected_end_at timestamptz,
  changed_at timestamptz,
  changed_by_label text
);
insert into public.site_maintenance (id) values (true);

alter table public.site_maintenance enable row level security;
revoke all on public.site_maintenance from public, anon, authenticated;
grant select on public.site_maintenance to anon, authenticated;
create policy "public reads maintenance status" on public.site_maintenance
  for select to anon, authenticated using (true);

create function public.maintenance_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select m.enabled from public.site_maintenance m where m.id), false)
$$;

create function public.maintenance_access_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.maintenance_enabled() or exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and p.role = 'admin'
  )
$$;
grant execute on function public.maintenance_enabled(), public.maintenance_access_allowed()
  to anon, authenticated;

create or replace function public.my_role() returns public.hear_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.active
    and (not public.maintenance_enabled() or p.role = 'admin')
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active
      and (not public.maintenance_enabled() or p.role = 'admin')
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
          public.is_hr()
          or c.approver_id = auth.uid()
          or public.is_eligible_approver(c.id, auth.uid())
        )
      )
      or exists (
        select 1 from public.case_participants cp
        where cp.case_id = c.id and cp.user_id = auth.uid()
      )
    )
  )
$$;

create or replace function public.case_can(p_case uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.cases;
  rel text;
begin
  if not public.is_active_user() then return false; end if;
  select * into c from public.cases where id = p_case;
  if c.id is null then return false; end if;
  rel := public.case_relation(c, auth.uid());
  if rel is null then return false; end if;
  return coalesce((public.case_perms(c, auth.uid(), rel) ->> p_perm)::boolean, false);
end
$$;

create function public.guard_site_maintenance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.maintenance_enabled() and auth.uid() is not null and not public.is_admin() then
    raise exception 'Hear is under maintenance. Please try again later.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'locations', 'departments', 'categories', 'sources', 'positions',
    'profiles', 'profile_signatures', 'invitations', 'company_settings', 'audit_log',
    'coc_versions', 'coc_draft', 'cases', 'case_participants', 'case_documents',
    'case_evidence', 'case_messages', 'case_log', 'notifications', 'terms_versions',
    'case_invites'
  ] loop
    execute format('drop policy if exists "maintenance gate" on public.%I', t);
    execute format(
      'create policy "maintenance gate" on public.%I as restrictive for all to authenticated using (public.maintenance_access_allowed()) with check (public.maintenance_access_allowed())',
      t
    );
    execute format(
      'create trigger site_maintenance_guard before insert or update or delete on public.%I for each row execute function public.guard_site_maintenance()',
      t
    );
  end loop;
end
$$;

drop policy if exists "maintenance gate" on storage.objects;
create policy "maintenance gate" on storage.objects as restrictive for all to authenticated
  using (public.maintenance_access_allowed())
  with check (public.maintenance_access_allowed());

create or replace function public.set_site_maintenance(
  p_enabled boolean,
  p_message text default null,
  p_expected_end_at timestamptz default null
) returns public.site_maintenance
language plpgsql security definer set search_path = '' as $$
declare
  actor public.profiles;
  result public.site_maintenance;
begin
  if not public.is_admin() then
    raise exception 'Only the System Admin can manage maintenance mode.';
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
revoke execute on function public.set_site_maintenance(boolean, text, timestamptz) from public, anon;
grant execute on function public.set_site_maintenance(boolean, text, timestamptz) to authenticated;

create function public.guard_site_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.maintenance_enabled() then
    raise exception 'Hear is under maintenance. Sign-up is temporarily closed.';
  end if;
  return new;
end
$$;
create trigger site_maintenance_signup_guard
  before insert on auth.users
  for each row execute function public.guard_site_signup();

create or replace function public.get_invitation(p_token text)
returns table (id uuid, email text, name text, role public.hear_role, give_approver boolean,
               token text, invited_by_label text, created_at timestamptz, accepted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.email, i.name, i.role, i.give_approver, i.token,
         coalesce(p.name, '—'), i.created_at, i.accepted_at
  from public.invitations i
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token and i.accepted_at is null and not public.maintenance_enabled()
$$;

create or replace function public.get_terms()
returns table (version integer, sections jsonb, published_at timestamptz, published_by_label text)
language sql stable security definer set search_path = '' as $$
  select t.version, t.sections, t.published_at, coalesce(p.name, 'Hear')
  from public.terms_versions t
  left join public.profiles p on p.id = t.published_by
  where public.maintenance_access_allowed()
  order by t.version desc
  limit 1
$$;
