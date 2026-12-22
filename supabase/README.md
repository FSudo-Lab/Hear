# Hear on Supabase (H-019)

Hear uses the team's shared Supabase project by default: its URL and browser
(publishable) key are in `src/lib/supabase/project.ts` (H-019.1). Set
`VITE_HEAR_BACKEND=demo` in `.env` to run on the built-in demo backend instead.
Unit tests always use the demo backend. Every feature runs on Supabase:

| Area            | On Supabase (H-019, H-020, H-019.2, H-016)                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accounts        | Sign in and out, sessions, forgot / reset / change password, own profile, notification preferences, eSignature, accounts created with a temporary password, account list and edits, Approver privilege |
| Reports         | Filing (evidence files and links), case list, case view, deciding reports, dashboard, recent activity, people picker                                                                                   |
| Notices         | NTE and NOD drafting, sending and approval; the written explanation; proceeding after the deadline                                                                                                     |
| Case work       | People in a case, case invitations, private and case chat, evidence files, Hear Assist                                                                                                                 |
| HR and admin    | Statistics, CSV export, activity log, audit log, company settings, report options, Terms and Conditions, site-wide maintenance mode                                                                    |
| Code of Conduct | Reading, editing, importing from a file, publishing                                                                                                                                                    |

The database schema for every feature is already in the migrations, with
row-level security on every table. Tables of features that are not moved yet
are read-only and are written through functions added in each feature's ticket.

## Set up a project

1. **Create the database.** In the Supabase dashboard, open **SQL Editor** and
   run the files in `migrations/` once each, in name order:
   `20261214000000_h019_foundation_and_auth.sql`, then
   `20261214010000_h019_terms.sql`, then
   `20261214020000_h019_client_table_grants.sql`, then
   `20261215000000_h020_approver_privilege.sql`, then
   `20261215010000_h020_1_hr_invites_hr.sql`, then
   `20261216000000_h021_auto_send_approvers.sql`, then
   `20261217000000_h019_2_reports.sql`, then
   `20261218000000_h019_2_notices.sql`, then
   `20261219000000_h019_2_everything_else.sql`, then
   `20261221000000_h021_1_no_approver_alert.sql`, then
   `20261222000000_h027_report_layout.sql`, then
   `20261223000000_h028_1_companies.sql`, then
   `20261223000000_h033_1_maintenance_mode.sql`, then
   `20261224000000_email_to_send.sql`, then
   `20261224010000_h028_1_with_maintenance.sql`, then
   `20261225000000_h028_2_separation.sql`, then
   `20261226000000_h028_4_company_setup.sql`, then
   `20261227000000_hear_revisions.sql`, then
   `20261228000000_case_invite_reported.sql`, then
   `20261229000000_realtime.sql`, then
   `20261230000000_case_chat_parties.sql`, then
   `20261231000000_call_fixes.sql`. With the Supabase CLI linked to the
   project, `supabase db push` does the same.

   **Report options.** Run `seed/demo_reference.sql` for the same categories,
   departments, locations, sources and positions as demo mode, or add your own
   in Settings. The report form needs at least one of each.

2. **Auth URLs.** In **Authentication → URL Configuration**, set **Site URL** to
   the app's address (for example `http://localhost:8080` in development) and
   add `<site>/**` to **Redirect URLs**. The wildcard matters: the password
   reset link carries `?token=email`, which an exact `<site>/reset-password`
   entry may not match, and Supabase then sends people to the Site URL instead.
3. **Email confirmation.** With **Confirm email** on (the default), a new user
   must open the confirmation email before signing in; the sign-up page says
   so. Turn it off for faster testing in a dev project only.
4. **Keys.** Nothing to do for the shared project. To use another project,
   copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY` (the publishable key) from **Project Settings →
   API**, then restart `npm run dev`. `.env` is git-ignored. Never put the
   `service_role` (secret) key in `.env`, `project.ts` or anywhere in the app.
5. **First System Admin.** Sign-up is invite-only (H-028.1), and an invitation
   cannot be for System Admin. Create an HR invitation in the SQL Editor:

   ```sql
   insert into public.invitations (email, name, role)
   values ('you@company.com', 'Your Name', 'hr')
   returning token;
   ```

   Open `<site>/signup?invite=<token>` and create the account with that email.
   Then make it the System Admin:

   ```sql
   update public.profiles set role = 'admin' where email = 'you@company.com';
   ```

   From then on, roles come only from invitations: the System Admin invites
   HR and employees, and so does HR (H-020.1). Approver is not an account type:
   HR switches the Approver privilege on Employee and HR accounts. On a
   project that already ran the H-019 files, running the H-020 file turns
   every approver account into an Employee with the privilege, keeping its
   APR- code, approver number, cases and history.

   **Development projects only:** instead of steps 5 and the invitations, run
   `seed/demo_accounts.sql` in the SQL Editor after all migrations. It creates
   the 8 demo-mode accounts (System Admin, 2 HR, 3 employees, and 2 employees
   with the Approver privilege as Approvers 1 and 2), already confirmed, all
   with the public password `hear1234`. Never run it on
   production. Remove them with
   `delete from auth.users where email like '%@demo.com';`.

## Branded emails

The Hear-styled auth emails are in `templates/`. In the dashboard open
**Authentication → Emails → Templates**, and for each one set the subject and
paste the whole file into the message body:

| Template             | Subject                     | File                              |
| -------------------- | --------------------------- | --------------------------------- |
| Confirm signup       | Confirm your Hear account   | `templates/confirm-signup.html`   |
| Reset password       | Reset your Hear password    | `templates/reset-password.html`   |
| Change email address | Confirm your new Hear email | `templates/change-email.html`     |
| Reauthentication     | Your Hear confirmation code | `templates/reauthentication.html` |

The files are not deployed with the app: after changing one, paste it again.

## App emails

Account invitations (temporary password), case invitations and the notice to a
reported employee are sent by the `send-email` Edge Function
(`supabase/functions/send-email`). It sends through Brevo when the Supabase
secrets `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` are set (`BREVO_SENDER_NAME`
is optional), and otherwise through the Apps Script web app in
`apps-script/Code.gs` (secret `APPS_SCRIPT_WEB_APP_URL`). These are Supabase
secrets, so no clone, Lovable preview or host needs them in `.env`. Brevo
delivers best from an address on a domain you verified in Brevo; a Gmail sender
is often marked as spam or rejected. The browser only names the email
(which account, invitation or case); `email_to_send()` checks that the
signed-in person may send it and returns the recipient from the database.

After the migrations are applied, someone with access to the project runs once:

```sh
npx supabase login
npx supabase secrets set --project-ref qeaxlceivvlsttcdhtjl APPS_SCRIPT_WEB_APP_URL=https://script.google.com/macros/s/<deployment>/exec
npx supabase functions deploy send-email --project-ref qeaxlceivvlsttcdhtjl --no-verify-jwt
```

`--no-verify-jwt` is safe: `email_to_send()` refuses anyone not signed in.
Optional secrets: `HEAR_APP_URL` (where email links point, default
`https://hear.fsudolab.com`) and `HEAR_SENDER_NAME` (default `Hear`).
Redeploy the function after changing `supabase/functions/`.

## Hear Assist with AI (H-029)

The `hear-assist` Edge Function (`supabase/functions/hear-assist`) answers case
questions and drafts the NTE with a language model, Google Gemini first. It reads the
case as the signed-in person (`get_case`, `list_messages`, `list_evidence`), so the model
sees only what that person may see, and it records each call in `ai_requests`: who, case,
task, provider, model, token counts and the outcome, never the question or the answer.
Only the company's System Admin can read that log. The System Admin can switch AI off and
set a monthly token limit in Settings (`update_ai_settings`).

Without a provider key the function answers `{fallback}` and the app uses its rule-based
assistant, so nothing changes until the key is set. Use a Google project with billing on:
Gemini's free tier may use what it is sent to improve Google's products, which is not
acceptable for HR case data. After `migrations/20270101000000_h029_ai_assist.sql`:

```sh
npx supabase secrets set --project-ref qeaxlceivvlsttcdhtjl GEMINI_API_KEY=<key> GEMINI_MODEL_FAST=<model> GEMINI_MODEL_DRAFT=<model>
npx supabase functions deploy hear-assist --project-ref qeaxlceivvlsttcdhtjl --no-verify-jwt
```

`GEMINI_MODEL_FAST` answers questions; `GEMINI_MODEL_DRAFT` writes drafts. Both must be
set.

Groq is the second provider: when Gemini is busy, out of quota or down, the same request
goes to Groq. It is used only when its three secrets are set too. Check Groq's data
terms with the client the same way as Gemini's before using it on real cases.

```sh
npx supabase secrets set --project-ref qeaxlceivvlsttcdhtjl GROQ_API_KEY=<key> GROQ_MODEL_FAST=<model> GROQ_MODEL_DRAFT=<model>
```

Optional: `AI_PROVIDERS`, the providers to try in order (default `gemini,groq`; `none`
turns AI off for every company). `--no-verify-jwt` is safe: the function refuses anyone
not signed in, and every database call runs as that person.

## Live updates

Screens show other people's changes as they happen through Supabase Realtime (a
websocket). `migrations/20261229000000_realtime.sql` adds the case tables, notifications
and profiles to the `supabase_realtime` publication; run it after the migrations above
(it is safe to run again). Realtime applies each listener's row-level security, so a
change reaches only people who can already read that row. Without it the app still
works, but screens update only on reload or when the tab regains focus.

## Adding a company

The first company's System Admin adds a company in the app: **System →
Companies → Add company**, with the company name and its HR officer's email. The
HR officer gets the usual temporary-password email; the company shows as
"Inactive" until they sign in and choose a password, and they then invite the
company's people. Companies can also be added in the SQL Editor (H-028.4), below.
Each one starts with the first company's current Terms and its active
categories, sources and positions (a starter list when there is nothing to
copy); its own HR adds locations, departments and the Code of Conduct.

```sql
-- Adds 3 companies, each with its own System Admin. Edit the 3 lines below first.
-- Code: 2 to 8 letters or digits. Rows still using example.com are skipped.
with input (company, code, admin_name, admin_email) as (values
  ('Company One',   'ONE',   'Admin One',   'admin1@example.com'),
  ('Company Two',   'TWO',   'Admin Two',   'admin2@example.com'),
  ('Company Three', 'THREE', 'Admin Three', 'admin3@example.com')
), made as materialized (
  select input.*, public.setup_company(company, code) as company_id
  from input where admin_email not like '%@example.com'
)
select company, admin_name, admin_email,
       public.setup_company_account(code, admin_name, admin_email) as temporary_password
from made where company_id is not null;
```

It is all or nothing. Hand each temporary password to its admin privately: they
choose their own at the first sign-in. For one more HR account in a company:
`select public.setup_company_account('CODE', 'Full Name', 'email', 'hr');`

With more than one company, SQL Editor inserts must name the `company_id`, and
maintenance mode belongs to the first company's System Admin. **Never re-run an
older migration file:** some would put back functions without the company check.

## Rules worth knowing

- Sign-up is invite-only (H-028.1). The database sets the role and the company
  from a valid, unused invitation whose email matches, and refuses an account
  without one. The client cannot choose or change a role or a company.
- Every company table has a required `company_id` (H-028.1). All existing data
  belongs to one company, and since H-028.4
  more companies can be added (see "Adding a company"). Policies, functions and foreign keys are limited to the caller's
  company (H-028.2); `src/test/db/separation.test.ts` checks every table and
  every function the app may call.
- Files are stored under `<company id>/` (H-028.2). Files stored before that
  keep their old path and still open, for their own company only.
- Full profiles (with email) are readable by their owner, HR and the System
  Admin only. eSignatures are readable only by their owner.
- Reports, NTEs and NODs go to every approver (H-021): an active account with
  the privilege that is not the reporter, the reported employee, a person listed
  in the report or a case-chat participant may see and decide the case. The
  first decision counts and `cases.approver_id` records who made it (empty until
  then). Running the H-021 file clears the chosen approver from reports still
  waiting, so any eligible approver can decide them.
- Nobody writes case rows directly: filing, deciding and every case view go
  through database functions that apply the same rules as the demo backend
  (H-019.2). The view is built per person in the database, so the reported
  employee never receives the reporter's hidden name, the evidence or
  staff-only timeline lines. There is no public case tracking: reporters follow
  their reports under My cases.
- A report with no approver free of conflict is approved automatically and goes
  straight to investigation; HR is told (Hear revisions). NTEs and NODs still
  wait for an approver and alert HR (H-021.1).
- The reported employee's view includes the description once they are notified;
  the reporter's name still follows the visibility setting.
- Bucket `chat-files` is private: files sent in a case chat live under
  `<case id>/<group|parties>/` and open only for people who may read that
  conversation; only people who may post there can upload. `parties` is the
  private chat between the reporter and the reported employee; files of the
  earlier reporter–HR chat (`private`) still open for those two.
- Storage buckets `evidence` and `coc-sources` are private. Evidence files live
  under `<case id>/`: the reporter and HR of an open case may upload there, and
  a file opens (through a 5-minute signed link) only for someone who may see that
  case's evidence. Code of Conduct source files are HR only. Supabase's own upload
  limit applies on top of Hear's 500 MB: on the Free plan it is 50 MB per file
  (raise it under **Storage → Settings** on a paid plan).
- Accounts made by HR or the System Admin get a temporary password and are
  confirmed at once (the emailed password proves the address). The person must
  choose their own password at first sign-in; only Hear's functions can clear
  that flag.
