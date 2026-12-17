-- H-027: each person's report form layout ("scroll" or "onepage"), kept on their profile so it
-- follows them across devices. Existing and new accounts start on "onepage", the current design.
alter table public.profiles
  add column report_layout text not null default 'onepage'
  constraint profiles_report_layout_check check (report_layout in ('scroll', 'onepage'));

-- HR and the System Admin may update other profiles, so RLS alone would let them change this too.
create function public.guard_report_layout() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Service role / SQL editor (no signed-in user) may change anything.
  if auth.uid() is not null and new.id <> auth.uid() then
    raise exception 'Only the account owner can change their report form layout.';
  end if;
  return new;
end
$$;

create trigger profiles_guard_report_layout
  before update on public.profiles
  for each row when (new.report_layout is distinct from old.report_layout)
  execute function public.guard_report_layout();

revoke execute on function public.guard_report_layout() from public, anon, authenticated;
