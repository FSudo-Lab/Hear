-- =============================================================================
-- H-019: Terms and Conditions on Supabase
--
-- Run after 20261214000000_h019_foundation_and_auth.sql.
-- Published versions are kept; each account records the version it accepted.
-- Anyone (signed in or not) can read the current version, because sign-up
-- shows it. Only HR or the System Admin can publish a new one.
-- =============================================================================

alter table public.profiles
  add column terms_accepted_version integer,
  add column terms_accepted_at timestamptz;

create table public.terms_versions (
  version integer primary key check (version >= 1),
  sections jsonb not null check (jsonb_typeof(sections) = 'array'),
  published_at timestamptz not null default now(),
  published_by uuid references public.profiles (id) on delete set null
);
-- No policies: read through get_terms(), written through publish_terms().
alter table public.terms_versions enable row level security;
revoke all on public.terms_versions from anon, authenticated;

-- Version 1: the suggested draft, for the company's legal team to replace.
insert into public.terms_versions (version, sections) values (1, jsonb_build_array(
    jsonb_build_object('id', 'purpose', 'title', $t$Purpose of Hear and who may use it$t$,
      'body', $t$Hear is a workplace tool for reporting concerns and following them through a documented process. Only people with an account from this company may use it. Do not use Hear for emergencies or for matters that belong to the police or another authority.$t$),
    jsonb_build_object('id', 'good-faith', 'title', $t$Reporting in good faith$t$,
      'body', $t$File a report only when you believe it is true. Knowingly filing a false report, or leaving out facts to mislead the people reviewing it, may lead to action under company policy. You do not need to be certain of every detail. Say what you know and what you are unsure about.$t$),
    jsonb_build_object('id', 'confidentiality', 'title', $t$Confidentiality and your identity$t$,
      'body', $t$Hear is confidential, not anonymous. HR and the approver assigned to your report can see your name. Whether the employee you report can see your name depends on the company's reporter-name setting at the time you file. That choice is saved on the case and does not change if the company setting changes later. When the setting is Hidden, the reported employee sees "Confidential reporter". When it is Shown, they see your full name.$t$),
    jsonb_build_object('id', 'retaliation', 'title', $t$No retaliation$t$,
      'body', $t$The company does not allow retaliation against someone for filing a report in good faith, for taking part in a review, or for refusing to join in retaliation. If you believe you are being treated unfairly because of a report, tell HR.$t$),
    jsonb_build_object('id', 'privacy', 'title', $t$Data privacy$t$,
      'body', $t$Hear handles personal information under the Data Privacy Act of 2012 (Republic Act No. 10173). A report may include your name, the names of the people involved, what happened, dates, location, evidence files, and messages on the case. HR, the assigned approver, and people HR adds to the case can see what they need for the review. The reported employee does not see the reporter's name when the case was filed under Hidden. Case records stay for as long as the company needs them for the review, for its records, and to meet legal duties, then are kept or removed under the company's retention practice.$t$),
    jsonb_build_object('id', 'use', 'title', $t$Acceptable use$t$,
      'body', $t$Upload evidence that is relevant to the report and that you are allowed to share. Do not upload malware, unrelated personal data, or files you know are illegal. In case chat, stay on the case, do not harass anyone, and do not share the case outside the people Hear already shows it to.$t$),
    jsonb_build_object('id', 'changes', 'title', $t$Changes to these terms$t$,
      'body', $t$HR or a System Admin may update these terms and publish a new version. The next time you sign in after a new version is published, Hear asks you to read and accept it before you continue. The version you accepted, and when you accepted it, is kept on your account. Each report also records the version in effect when you submitted it.$t$)
));

-- The terms columns change only through accept_terms() or at sign-up.
create or replace function public.guard_profile_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if;
  if (new.terms_accepted_version is distinct from old.terms_accepted_version
      or new.terms_accepted_at is distinct from old.terms_accepted_at)
     and coalesce(current_setting('hear.terms_write', true), '') <> 'on' then
    raise exception 'Accept the Terms and Conditions from the terms page.';
  end if;
  return new;
end
$$;

create trigger profiles_guard_terms
  before update on public.profiles
  for each row execute function public.guard_profile_terms();

create function public.get_terms()
returns table (version integer, sections jsonb, published_at timestamptz, published_by_label text)
language sql stable security definer set search_path = '' as $$
  select t.version, t.sections, t.published_at, coalesce(p.name, 'Hear')
  from public.terms_versions t
  left join public.profiles p on p.id = t.published_by
  order by t.version desc
  limit 1
$$;

create function public.accept_terms() returns void
language plpgsql security definer set search_path = '' as $$
declare
  v integer := (select max(version) from public.terms_versions);
  me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid();
  if not found or not me.active then
    raise exception 'Sign in to accept the Terms and Conditions.';
  end if;
  if me.terms_accepted_version is distinct from v then
    perform set_config('hear.terms_write', 'on', true);
    update public.profiles set terms_accepted_version = v, terms_accepted_at = now()
    where id = me.id;
    perform set_config('hear.terms_write', '', true);
    perform public.write_audit('Accepted Terms and Conditions version ' || v, true);
  end if;
end
$$;

create function public.publish_terms(p_sections jsonb)
returns table (version integer, sections jsonb, published_at timestamptz, published_by_label text)
language plpgsql security definer set search_path = '' as $$
declare
  cur public.terms_versions;
  cleaned jsonb := '[]'::jsonb;
  used text[] := '{}';
  s jsonb;
  i integer;
  v_title text;
  v_body text;
  v_id text;
begin
  if not (public.is_hr() or public.is_admin()) then
    raise exception 'Only HR or the System Admin can publish the Terms and Conditions.';
  end if;
  if jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then
    raise exception 'Add at least one section.';
  end if;
  if jsonb_array_length(p_sections) > 12 then
    raise exception 'Keep the terms to 12 sections or fewer.';
  end if;

  for s, i in select e, o::integer from jsonb_array_elements(p_sections) with ordinality as x (e, o)
  loop
    v_title := trim(coalesce(s ->> 'title', ''));
    v_body := trim(coalesce(s ->> 'body', ''));
    if length(v_title) not between 3 and 150 then
      raise exception 'Each section title needs 3 to 150 characters.';
    end if;
    if length(v_body) not between 20 and 8000 then
      raise exception 'Each section needs 20 to 8,000 characters.';
    end if;
    v_id := lower(trim(coalesce(s ->> 'id', '')));
    if v_id !~ '^[a-z0-9-]{1,40}$' or v_id = any (used) then
      v_id := 'section-' || i;
    end if;
    used := used || v_id;
    cleaned := cleaned || jsonb_build_array(jsonb_build_object('id', v_id, 'title', v_title, 'body', v_body));
  end loop;

  select * into cur from public.terms_versions order by version desc limit 1 for update;
  -- Same titles and texts: nothing new to publish.
  if not (select coalesce(jsonb_agg(jsonb_build_array(e ->> 'title', e ->> 'body')), '[]')
          from jsonb_array_elements(cur.sections) e)
         is distinct from
         (select coalesce(jsonb_agg(jsonb_build_array(e ->> 'title', e ->> 'body')), '[]')
          from jsonb_array_elements(cleaned) e) then
    return query select * from public.get_terms();
    return;
  end if;

  insert into public.terms_versions (version, sections, published_by)
  values (cur.version + 1, cleaned, auth.uid());
  perform public.write_audit('Published Terms and Conditions version ' || (cur.version + 1));
  return query select * from public.get_terms();
end
$$;

-- Sign-up: an account that ticked "I agree" accepts the version current then.
create function public.handle_new_user_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.raw_user_meta_data ->> 'accept_terms', '') = 'true' then
    perform set_config('hear.terms_write', 'on', true);
    update public.profiles
    set terms_accepted_version = (select max(version) from public.terms_versions),
        terms_accepted_at = now()
    where id = new.id;
    perform set_config('hear.terms_write', '', true);
  end if;
  return new;
end
$$;

-- Fires after on_auth_user_created (triggers run in name order), once the profile exists.
create trigger on_auth_user_created_terms
  after insert on auth.users
  for each row execute function public.handle_new_user_terms();

revoke execute on function public.get_terms(), public.accept_terms(), public.publish_terms(jsonb),
  public.guard_profile_terms(), public.handle_new_user_terms() from public, anon;
grant execute on function public.get_terms() to anon, authenticated;
grant execute on function public.accept_terms(), public.publish_terms(jsonb) to authenticated;
