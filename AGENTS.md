<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Application structure
- Every screen reads and writes through `getApi()` in `src/lib/hear.tsx` (contract in `src/lib/types.ts`). By default it uses the team's shared Supabase project (`src/lib/supabase/project.ts`, browser key only) through `src/lib/supabase/`; `.env` can name another project (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) or switch to the local demo backend in `src/lib/mock/` with `VITE_HEAR_BACKEND=demo`. Unit tests always use the demo backend. Every feature runs on Supabase (H-019, H-019.2), and the demo backend keeps working with the same behaviour; a new feature needs both. Schema changes go in new files under `supabase/migrations/` with RLS on every table (see `supabase/README.md`). `src/test/server.test.ts` must keep passing.
- Public pages: landing `/`, `/signin` (email + password with a demo-accounts helper), `/signup` (no role picker; the role comes only from an `?invite=` link), `/forgot-password`, and `/reset-password`. There is no public case tracking: reporters follow their reports under My cases.
- Signed-in pages live under the `_app` layout and keep the original Hear look: soft blue gradient, glass header spanning the full width (logo far left, controls far right), a narrow nav on the left (H-025.1; tablets open it as a drawer from the left), and a content column that alone scrolls and fills the remaining width. There is no right rail: Recent activity is its own page (`/activity`, audit entries for the System Admin) and "File a report" lives in the nav only. Phones get the nav as pills. Use `PageHeader` and `Panel` from `src/components/app-shell.tsx`.
- Brand: one logo (`src/components/brand/logo.tsx`), light blue only — Hear Blue #3A9BDC, actions #1D6FB8, ink #0F2340, page #EEF5FB; no orange.
- Reports are confidential, not anonymous: HR, approvers and other case participants see the reporter's name, while the reported employee's visibility (`Hidden` = "Confidential reporter" by default, or `Shown`) follows the company HR Setting snapshotted onto each case when filed. Public tracking and CSV exports do not disclose the reporter's name. There is no "keep my identity hidden" option. Reports go to every approver (H-021); there is no approver picker. The report form has no "Policy concerned" field (H-025): HR picks the policy on the NTE, and older cases keep the policy they were filed with. On laptop screens (1366×768 and up) the report form fits one screen in three columns.
- Account types are System Admin, HR and Employee (single organisation). System Admin and HR both invite HR and employees (H-020.1). Approver is a privilege, not an account type (H-020): only HR switches it on or off for Employee and HR accounts (Accounts edit, Settings → Approvers, or "Give approver privilege" on an invite). Approver numbers are assigned on first grant and kept. Every report, NTE and NOD goes to all active approvers except the reporter, the reported employee, the people listed in the report and case-chat participants; the first decision counts and is recorded on the case. With no eligible approver the report is still filed and HR is alerted.
- Case workspace (`/cases/$caseId`) is a large modal with three fixed-height columns — details/review/evidence/timeline (view controls, not scrolling), documents (widest, one-document selector, expand + print), chat (private reporter–HR thread kept separate from the group chat; history scrolls, composer fixed). Below 1024px the columns become tabs.
- Notices are edited in `DocumentEditor` with a live `DocumentSheet` preview, which is also what prints. eSignatures are saved in Settings only after an "I agree" check.
- Every screen must work at 375px and 1440px.
