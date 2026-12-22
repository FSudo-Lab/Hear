-- H-029: AI Assist backend. The hear-assist Edge Function calls a language model (Google
-- Gemini first) and logs each call here: who, which case, which task, which provider and
-- model, token counts and the outcome. No prompt or answer text is ever stored.
-- Each company can switch the AI assistant off and set a monthly token limit.
-- Safe to run again.

-- ---------------------------------------------------------------------------
-- Company AI settings. AI is on for a company only when ai_enabled is true AND the Edge
-- Function has a provider key (a Supabase secret), so "on by default" changes nothing until
-- someone sets GEMINI_API_KEY.
-- ---------------------------------------------------------------------------
alter table public.company_settings
  add column if not exists ai_enabled boolean not null default true,
  add column if not exists ai_monthly_token_limit integer;
alter table public.company_settings drop constraint if exists company_settings_ai_limit_positive;
alter table public.company_settings
  add constraint company_settings_ai_limit_positive
  check (ai_monthly_token_limit is null or ai_monthly_token_limit > 0);

-- ---------------------------------------------------------------------------
-- The request log
-- ---------------------------------------------------------------------------
create table if not exists public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  user_id uuid,
  case_id uuid,
  task text not null check (task in ('chat', 'draft_nte', 'check_document', 'draft_nod')),
  provider text not null,
  model text not null default '',
  fallback_used boolean not null default false,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  status text not null check (status in ('ok', 'error', 'blocked', 'fallback')),
  created_at timestamptz not null default now(),
  constraint ai_requests_user_id_fkey foreign key (company_id, user_id)
    references public.profiles (company_id, id) on delete set null (user_id),
  constraint ai_requests_case_id_fkey foreign key (company_id, case_id)
    references public.cases (company_id, id) on delete set null (case_id)
);
create index if not exists ai_requests_company_id on public.ai_requests (company_id, created_at);

alter table public.ai_requests enable row level security;
revoke all on public.ai_requests from public, anon, authenticated;
grant select on public.ai_requests to authenticated;
grant all on public.ai_requests to service_role;

drop policy if exists "own company" on public.ai_requests;
create policy "own company" on public.ai_requests as restrictive for all to authenticated
  using (company_id = (select public.my_company_id()))
  with check (company_id = (select public.my_company_id()));
drop policy if exists "System Admin reads" on public.ai_requests;
create policy "System Admin reads" on public.ai_requests for select to authenticated
  using ((select public.my_role()) = 'admin' and (select public.is_active_user()));

drop trigger if exists ai_requests_guard_company on public.ai_requests;
create trigger ai_requests_guard_company before insert or update on public.ai_requests
  for each row execute function public.guard_company_id();

-- ---------------------------------------------------------------------------
-- Written by the Edge Function only (service role). The company comes from the user's
-- profile, never from the caller.
-- ---------------------------------------------------------------------------
create or replace function public.log_ai_request(
  p_user uuid, p_case uuid, p_task text, p_provider text, p_model text,
  p_fallback boolean, p_in integer, p_out integer, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  co uuid := (select company_id from public.profiles where id = p_user);
begin
  if co is null then raise exception 'Unknown user.'; end if;
  insert into public.ai_requests (company_id, user_id, case_id, task, provider, model,
    fallback_used, input_tokens, output_tokens, status)
  values (co, p_user, p_case, p_task, coalesce(p_provider, ''), coalesce(p_model, ''),
    coalesce(p_fallback, false), greatest(coalesce(p_in, 0), 0), greatest(coalesce(p_out, 0), 0),
    p_status);
end
$function$;
revoke execute on function public.log_ai_request(uuid, uuid, text, text, text, boolean, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.log_ai_request(uuid, uuid, text, text, text, boolean, integer, integer, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- What the app and the Edge Function ask: is AI on, the monthly limit, and the tokens used
-- this calendar month (Philippine time) by the caller's company.
-- ---------------------------------------------------------------------------
create or replace function public.ai_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  co uuid := public.my_company_id();
  s record;
  month_start timestamptz :=
    date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
begin
  if co is null or not public.is_active_user() then
    raise exception 'Sign in again to use Hear Assist.';
  end if;
  select ai_enabled, ai_monthly_token_limit into s
  from public.company_settings where company_id = co;
  return jsonb_build_object(
    'enabled', coalesce(s.ai_enabled, true),
    'limit', s.ai_monthly_token_limit,
    'used', coalesce((select sum(input_tokens + output_tokens) from public.ai_requests
                      where company_id = co and created_at >= month_start), 0));
end
$function$;
revoke execute on function public.ai_status() from public, anon;

create or replace function public.update_ai_settings(p_enabled boolean, p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  co uuid := public.my_company_id();
  prev record;
  changes text[] := '{}';
begin
  if public.my_role() is distinct from 'admin' or not public.is_active_user() then
    raise exception 'Only the System Admin can change the AI assistant settings.';
  end if;
  if p_enabled is null then raise exception 'Choose on or off.'; end if;
  if p_limit is not null and p_limit < 1 then
    raise exception 'The monthly limit must be at least 1 token, or empty for no limit.';
  end if;
  select ai_enabled, ai_monthly_token_limit into prev
  from public.company_settings where company_id = co;

  insert into public.company_settings (company_id, ai_enabled, ai_monthly_token_limit, updated_at)
  values (co, p_enabled, p_limit, now())
  on conflict (company_id) do update
    set ai_enabled = excluded.ai_enabled,
        ai_monthly_token_limit = excluded.ai_monthly_token_limit,
        updated_at = now();

  if coalesce(prev.ai_enabled, true) is distinct from p_enabled then
    changes := changes || ('Turned the AI assistant ' || case when p_enabled then 'on' else 'off' end);
  end if;
  if prev.ai_monthly_token_limit is distinct from p_limit then
    changes := changes || case when p_limit is null then 'removed its monthly limit'
      else 'set its monthly limit to ' || p_limit || ' tokens' end;
  end if;
  if cardinality(changes) > 0 then
    if not changes[1] like 'Turned%' then changes[1] := 'Changed the AI assistant: ' || changes[1]; end if;
    perform public.write_audit(array_to_string(changes, ' and '));
  end if;
  return jsonb_build_object('enabled', p_enabled, 'limit', p_limit);
end
$function$;
revoke execute on function public.update_ai_settings(boolean, integer) from public, anon;
