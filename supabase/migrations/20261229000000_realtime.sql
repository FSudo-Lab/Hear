-- Live updates: the app listens to changes in these tables over Supabase Realtime (a websocket)
-- and refetches what is on screen. Realtime checks every change against the listener's
-- row-level security, so people only hear about rows they can already read, and never another
-- company's. Safe to run again: each table is added once.
do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array[
    'cases', 'case_messages', 'case_log', 'case_documents', 'case_evidence',
    'case_participants', 'case_invites', 'notifications', 'profiles'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;
