-- H-028.1 and H-033.1 both redefine my_role() and is_active_user(), and their migrations
-- share a timestamp: whichever ran last dropped the other's rule. Keep both: the person's
-- company must be active (H-028.1), and during maintenance only the System Admin gets
-- through (H-033.1).
--
-- Runs after 20261223000000_h028_1_companies.sql and
-- 20261223000000_h033_1_maintenance_mode.sql. Safe to run more than once.
create or replace function public.my_role() returns public.hear_role
language sql stable security definer set search_path = '' as $$
  select p.role
  from public.profiles p
  join public.companies c on c.id = p.company_id
  where p.id = auth.uid() and p.active and c.status = 'active'
    and (not public.maintenance_enabled() or p.role = 'admin')
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_role() is not null
$$;
