-- RLS controls which rows authenticated users can access; these grants allow
-- PostgREST to reach the tables used by the H-019 client API.
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.profile_signatures to authenticated;
grant select on public.invitations, public.company_settings to authenticated;
grant select, update on public.notifications to authenticated;
