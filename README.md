# Clearvoice Report Compass

## Run the H-001 mockup for QA

Open the interactive demo locally with Node.js and npm. For a fresh checkout:

```sh
git clone --branch task/H-001 --single-branch https://github.com/FSudo-Lab/Hear.git
cd Hear
npm ci
npm run dev
```

Open the **Local** URL printed in the terminal. On the homepage, choose **Sign in to report**, select a demo account, then choose **Sign in** to reach the dashboard. **Create account** opens the registration form.

To test the production build locally, run `npm run build` followed by `npm run preview` and open the URL it prints. The first production preview downloads the pinned Wrangler CLI to run the Cloudflare worker locally.

### Homepage screenshot

<img width="1915" height="1074" alt="image" src="https://github.com/user-attachments/assets/cbcaeae7-c414-4f22-898f-85894a2cce18" />

make a whistleblower app with this design(1st image attached) and the whistle contains

system admin: can invite HR
HR account: can see who report who
employees: can report who, search code-number for report, and do NTE and NOD and etc required for whistleblower
Approver: can approver employees did and hr did

make accounts dummy where I can just logged in to them in logged in

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/9afa379a-8e7f-4fa2-9bcb-5565c86ba9dc).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
## Issue

H-001 calls for an initial Hear UI mockup based on the previous version and the requested revisions. Employees, HR, and approvers need to walk through a case from reporting to resolution, while system admins need to review how workspace access is managed.

## Solution

- Added role-specific dashboards, navigation, and a guided tour that spotlights key features. Users can replay the tour from Settings.
- Built the confidential reporting flow with draft saving, submission confirmation, and case tracking.
- Added a case workspace for reviewing details, evidence, notices, and conversations. Users can enter and exit full screen while keeping their place.
- Added confirmation dialogs for sign-out, account activation changes, and eSignature removal.
- Updated the Hear logo for dark mode and removed global quick search.

## Files Changed

- `src/routes/` and `src/components/` — role-specific pages, reporting forms, case workspace, guided tour, and shared controls.
- `src/lib/mock/`, `src/lib/hear.tsx`, and `src/lib/types.ts` — local demo data and the API used by the screens.
- `src/styles.css` and `public/` — theme, branding, and responsive layout.
- `src/test/` — routing and case workflow tests.

## Testing and Verification

- All 19 automated tests passed.
- TypeScript check and production build passed.
- ESLint reported 0 errors and 18 warnings.

## Database / API Changes

The mockup uses a local demo backend with sample accounts and cases. No database migration or production deployment is included.
