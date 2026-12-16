-- =============================================================================
-- Starter report options for a Supabase project (H-019.2)
--
-- The same categories, departments, locations, sources of knowledge and
-- positions as demo mode, so the report form has something to choose from.
-- HR and the System Admin can rename, add or turn off any of them afterwards
-- in Settings.
--
-- Run it in the Supabase SQL Editor after all the migrations. It is safe to
-- run more than once: an option whose name already exists is left alone.
-- =============================================================================

insert into public.categories (name, subcategories)
select v.name, v.subs from (values
  ('Fraud', array['Expense claims', 'Payroll', 'Procurement', 'Asset misuse']),
  ('Harassment', array['Verbal', 'Sexual', 'Bullying', 'Discrimination']),
  ('Safety violation', array['Unsafe conditions', 'Faulty equipment', 'Ignored protocol']),
  ('Conflict of interest', array['Undisclosed relationship', 'Vendor interest', 'Gifts and favors']),
  ('Misconduct', array['Attendance', 'Insubordination', 'Confidentiality breach', 'Substance use']),
  ('Data privacy', array['Data leak', 'Unauthorized access'])
) as v (name, subs)
where not exists (select 1 from public.categories c where lower(c.name) = lower(v.name));

insert into public.departments (name)
select v.name from (values
  ('Sales'), ('Finance'), ('Operations'), ('Human Resources'), ('IT'), ('Legal'),
  ('Compliance'), ('Marketing'), ('Customer Service'), ('Logistics')
) as v (name)
where not exists (select 1 from public.departments d where lower(d.name) = lower(v.name));

insert into public.locations (name)
select v.name from (values
  ('Head office, Makati'), ('Ortigas branch'), ('Cebu branch'), ('Davao branch'),
  ('Warehouse, Laguna'), ('Remote or online')
) as v (name)
where not exists (select 1 from public.locations l where lower(l.name) = lower(v.name));

insert into public.sources (name)
select v.name from (values
  ('I saw it happen'), ('It happened to me'), ('A colleague told me'),
  ('Found in documents or records'), ('Saw it in chat or email')
) as v (name)
where not exists (select 1 from public.sources s where lower(s.name) = lower(v.name));

insert into public.positions (name)
select v.name from (values
  ('Associate'), ('Senior Associate'), ('Supervisor'), ('Manager'), ('Director'),
  ('HR Officer'), ('Compliance Officer')
) as v (name)
where not exists (select 1 from public.positions p where lower(p.name) = lower(v.name));
