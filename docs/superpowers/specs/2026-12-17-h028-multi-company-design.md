# H-028 Multi-Company Support: design

Status: waiting for approval. Ticket: https://trello.com/c/HsAqxWiM

## Why

Hear holds one company's data. FSudo wants one deployment to serve several client companies, with
no way for a person in one company to see, search, count or open anything from another. Reports are
confidential, so a leak between companies is the worst possible failure. When a choice is between
convenient and separate, separate wins.

## Goals

- Every company-owned row belongs to exactly one company, enforced by the database.
- Current users see no change when their data moves into the first company.
- FSudo staff can create, rename, suspend and invite companies without seeing case content.
- The demo backend behaves the same way, with two companies.

## Not included

- One person in two companies. One email is one account in one company.
- A company switcher, billing, custom domains or per-company themes beyond name and logo.
- Super Admin access to reports, evidence, chat or documents.

## Approaches considered

| Approach                                   | Trade-off                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **A. Shared database, in stages (chosen)** | Reviewable PRs. A second company cannot exist until the last stage, so a gap in an earlier stage cannot leak data. |
| B. Shared database, one PR                 | Finished in one step, but 78 functions and 35 policies in one review is unsafe.                                    |
| C. One Supabase project per company        | Strongest separation, but every migration and deployment is repeated per company. The ticket advises against it.   |

## What the code does today

- 78 database functions that read or write company tables are `security definer`: they skip
  row-level security, so policies alone do not separate companies. Nearly every screen uses them.
- Sign-up is open: an account without an invitation becomes an Employee. The ticket assumes it is
  invite-only.
- Case codes are random (`HEAR-26-T2K4`). `case_code_seq` exists but is not used.
- Files are stored as `evidence/<case id>/...` and `coc-sources/drafts/...`, with no company folder.
- `company_settings` and `coc_draft` allow one row only. `coc_versions` and `terms_versions` number
  versions globally.
- The documented way to make the first System Admin is an open sign-up followed by an SQL update.

## Design

### Who belongs where

- `companies`: id, name, code (2 to 8 capital letters or digits, unique), logo, status
  (`active` / `suspended`), created_at.
- `profiles.company_id` is required and never changes after the account is created.
- `my_company_id()` returns the signed-in person's company, or null if their account is inactive or
  their company is suspended.
- `my_role()` and `is_active_user()` also answer "no" for a suspended company. Every existing check
  already relies on them, so suspending also stops direct calls to Supabase, not just the screens.

### Super Admin

- Kept in its own table, `platform_admins`, with no row in `profiles`. It therefore cannot appear in
  a company's lists and has no company role, so existing functions refuse it without new checks.
- Super Admins are added only in the Supabase SQL Editor. The app has no way to create one.
- They see company name, code, status, user count and case count. Nothing else.

### Separation: three layers

1. **Policies.** Each company table gets one extra _restrictive_ policy:
   `company_id = my_company_id()`. Postgres applies it on top of every existing policy, so the
   current role rules stay as they are and a future policy cannot loosen the separation.
2. **Functions.** Each of the 78 functions is limited to the caller's company. Shared checks
   (`can_view_case`, `is_case_staff`, `case_relation`, `eligible_approver_ids`, `is_eligible_approver`)
   are fixed first, because most case functions go through them. Lists, counts, statistics and exports
   are then fixed one by one.
3. **Links between rows.** Foreign keys include the company (`(company_id, case_id)` and similar), so
   the database refuses a case in company A that names a person, location or approver from company B,
   even if a function has a mistake.

`company_id` is never accepted from the browser. The column defaults to `my_company_id()`, and a
trigger refuses any other value or a later change.

A case in another company gives the same "not found" answer as a case that does not exist. Inviting
an email used in another company gives a neutral message that does not say where it is used.

### Files

- New files: `evidence/<company id>/<case id>/...` and `coc-sources/<company id>/...`.
- Existing files stay where they are, because SQL cannot move stored files. Their old paths are
  checked through the case (or draft) they belong to, which has a company. Nothing is re-uploaded.

### Sign-up

- An account needs a valid invitation; the invitation decides the company and the role.
- The sign-up page without an invitation says "Ask your HR team for an invitation".
- First administrator on an empty database: an SQL snippet in `supabase/README.md` creates an
  invitation, and the person signs up through its link. This replaces today's steps.

### Numbering

- New cases: `<CODE>-<year>-<4 digits>`, for example `FSUDO-2026-0001`, counted per company and
  year. Existing codes are kept.
- User codes and approver numbers are counted per company.
- Location, department, category, source and position names are unique per company.

### Existing data

The migration creates one company and assigns every existing row to it before the column becomes
required. Name and code are set at the top of the file: **"FSudo Lab" / `FSUDO`** for now. It runs
as one transaction: if any step fails, nothing changes.

## Stages

Each stage is its own branch and PR into `development`, and covers both backends.

| Stage                         | Contents                                                                                                                        | What users notice              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **H-028.1 Foundation**        | `companies`, `company_id` on all tables, existing data moved, `my_company_id()`, invite-only sign-up, first-administrator steps | Open sign-up is closed         |
| **H-028.2 Separation**        | Restrictive policies, all functions, company-aware foreign keys, file rules, two-company tests                                  | Nothing                        |
| **H-028.3 Per-company setup** | Settings, Terms, Code of Conduct, case numbers, name and logo in the header                                                     | New case numbers, company name |
| **H-028.4 Super Admin**       | `/platform/companies`, create, edit, suspend, invite the first administrator                                                    | Only FSudo staff               |

Until H-028.4 the database refuses a second company outright. H-028.4 removes that block, and must
not be merged until every H-028.2 test passes.

## Testing

- **Database:** all migrations run in a throwaway local Postgres, never the shared project. Two
  companies with matching data are created, then every table and every function is called as each role
  in company A, and the test fails if anything from company B appears. The test reads the list of
  tables and functions from the database, so a new one without a company check fails by default.
- **Migration:** run against a filled single-company database, comparing row counts and what each
  role sees before and after.
- **Demo backend:** the same separation cases in `src/test/server.test.ts`.
- **Screens:** 375px and 1440px.

## Risks

- **The shared Supabase project is live and has no automatic backups.** Export the data before
  running each migration.
- **Order matters:** run each migration, then deploy its app version. Each migration must also work
  with the app version before it.
- **H-033.2 (backup and restore)** must be per company once this lands.
- **H-027** (PR #47) changes some of the same files and should merge before H-028.1.

## Notes from building H-028.2

- The per-company keys for settings, Code of Conduct, Terms, option names, user codes and approver
  numbers moved from H-028.3 into H-028.2. With shared keys, one company saving its draft or settings
  would overwrite the other's.
- `company_id` still falls back to the only company for rows written in the SQL Editor (no signed-in
  user), so the first-administrator steps and seeds keep working. With two companies it must be given.
- Location and department names are unique per company through `save_ref_item()`, not an index: older
  databases may hold duplicates that an index would refuse.
- **For H-028.3:** someone not signed in sees no Terms once there are two companies. The sign-up page
  must show the Terms of the company in the invitation.
- **For H-028.4:** `set_site_maintenance()` covers the whole site, but any company's System Admin can
  call it. It must move to Super Admins before a second company exists.

## Notes from building the first part of H-028.4

- Built before the Super Admin screens, so client companies can start: the one-company block is
  replaced by `setup_company()` and `setup_company_account()`, for the SQL Editor only.
- Maintenance mode now belongs to the first company's System Admin.
- Someone not signed in sees the first company's Terms. Showing the inviting company's Terms on the
  sign-up page is still H-028.3.
- Still to do: `/platform/companies`, `platform_admins`, suspending from the app, and the company
  name and logo in the header (H-028.3).

## To confirm with the client

None of these block H-028.1.

1. The company name and short code for the existing data.
2. The case number format.
3. One email belongs to one company.

## Left to the builder

Trigger and index names, how functions are grouped within the H-028.2 migration, and the exact
wording of messages not quoted above.
