-- =============================================================================
-- Fixes from the review call of Dec 21
--
-- * The people in a case chat (witnesses and others HR adds, and the people named in
--   the report once the Notice to Explain is issued) read the description of what
--   happened. Before, their case page said the allegations were in the Notice to
--   Explain, which they cannot open.
-- * An approved NTE or NOD always carries the approver's eSignature. Before, an
--   approver with no saved eSignature could approve, and the notice went out unsigned.
--
-- Safe to run more than once.
-- =============================================================================

create or replace function public.get_case(p_case uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.cases;
  rel text;
  v jsonb;
begin
  select * into c from public.cases where id = p_case and company_id = public.my_company_id();
  if c.id is not null then rel := public.case_relation(c, auth.uid()); end if;
  -- Same message for "missing" and "forbidden" so a case id alone reveals nothing.
  if rel is null then
    raise exception 'This case does not exist or you do not have access to it.';
  end if;
  v := public.case_view_json(c, auth.uid(), rel);
  if rel = 'participant' then
    v := v || jsonb_build_object('description', c.description);
  end if;
  return v;
end
$$;

-- Runs inside decide_document, as its owner, for the approver who decides.
create or replace function public.sign_approved_notice() returns trigger
language plpgsql set search_path = '' as $$
declare
  sig jsonb;
begin
  if new.kind in ('nte', 'nod') and old.status = 'pending_approval' and new.status = 'approved'
     and coalesce(jsonb_typeof(new.approval -> 'signature'), 'null') = 'null' then
    sig := public.my_signature_stamp();
    if sig is null then
      raise exception 'Save your eSignature in Settings first. An approved notice carries your signature.';
    end if;
    new.approval := jsonb_set(coalesce(new.approval, '{}'::jsonb), '{signature}', sig);
  end if;
  return new;
end
$$;

drop trigger if exists sign_approved_notice on public.case_documents;
create trigger sign_approved_notice
  before update of status on public.case_documents
  for each row execute function public.sign_approved_notice();

revoke execute on function public.sign_approved_notice() from public, anon, authenticated;
