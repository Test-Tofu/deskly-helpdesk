# End-to-end QA checklist

One page that answers the brief's "show us what you checked and what you did
not" (feature 9, definition of done 22). It maps every item of
[`brief/definition-of-done.md`](../brief/definition-of-done.md) to how it is
verified, where, and its status. The latest recorded run, with its output, is
[`docs/verification-report.md`](verification-report.md).

## How to run it (repeatable)

```bash
npm run dev:db                                  # Postgres in Docker
npm run --workspace backend prisma:migrate:deploy
npm run --workspace backend prisma:seed         # demo orgs + the platform admin login
npm run dev:backend                             # terminal 1
npm run verify:e2e                              # terminal 2: about two minutes
```

`npm run verify:e2e` (`scripts/verify-e2e.sh`) drives the **running** API with
`curl`, prints one pass/fail line per check, ends with `N passed, M failed, K
skipped`, and prints the list of what it does not check. It exits non-zero on
any failure. It creates real, timestamped organizations, so use a development
or test database. The `/verify-e2e` skill (`.claude/skills/verify-e2e/`) wraps
this for an AI agent.

Against the **deployed** app (no credentials; creates two labelled test
organizations): `SITE=https://<vercel-url> API=https://<api-url> npm run verify:live`
(`scripts/live-smoke.sh`). `SMOKE_FLOW=0` makes it read-only.

The unit and integration test suites are a separate layer (they run against a
real Postgres but call the app in-process): `npm run test:backend:unit`,
`npm run test:backend:integration`, `npm run test --workspace frontend`. CI runs
all of them plus lint and typecheck on every push.

**Status key.** **E2E**: checked against the running API by `verify:e2e`.
**Test**: covered by an automated test (in-process or component). **Manual**:
needs a person in a browser; steps at the end. **Not checked**: said so plainly.

## As a customer

| # | Item | How it is verified | Status |
|---|---|---|---|
| 1 | Sign up, get a new organization | e2e section 1; `auth.test.ts`; `SignupPage.test.tsx` | E2E + Test, and on the live site by `npm run verify:live` |
| 2 | Log out and in; password reset | e2e sections 1-2 (login, refresh rotation, logout, reset, reuse refused, change password); `auth.test.ts`; `settings.test.ts` | E2E + Test |
| 3 | Invite a teammate; link shown on screen | e2e section 4; `invites.test.ts`; `TeamPage.test.tsx`. The link is shown in the UI because no email provider is wired up (decision #9) | E2E + Test |
| 4 | Teammate creates a ticket, comments, changes status | e2e sections 3-4; `tickets.test.ts`; `TicketDetailPage.test.tsx` | E2E + Test |
| 5 | AI draft, and a clear message when the AI is slow or fails | e2e section 5 (200 with a key; 503 without; a 502 is retried once); `aiDraft.test.ts` (provider retry, timeout, a failure refunds the quota); `TicketDetailPage.test.tsx` (confirm dialog, error text) | E2E + Test. Draft *quality* **not checked** |
| 6 | See drafts used against the plan limit | e2e section 5 (`aiDraftsUsedThisMonth`); `BillingPage.test.tsx` | E2E + Test |
| 7 | Reach the free limit and be stopped with a clear message | e2e sections 4 (seats) and 9 (AI drafts, limit lowered by the admin); `invites.test.ts`; `aiDraft.test.ts` | E2E + Test |
| 8 | Upgrade to Pro through Stripe Checkout (test mode) | e2e proves the checkout session is created (200 with keys) and role gating; `billing.test.ts` mocks Stripe for the webhook paths | **Manual**: pay with test card `4242 4242 4242 4242` with `stripe listen` running. **Not checked by automation** |
| 9 | Downgrade or cancel; limits come back | e2e: downgrading a FREE plan is refused; the admin "Set Free" path restores 3 seats / 50 drafts; `billing.test.ts` (Stripe mocked) | Partly E2E. A real Stripe-backed downgrade is **Manual / not checked** |
| 10 | Guessing another org's ticket id is refused; a second signup is separate | e2e sections 1 and 3; `multitenancy.test.ts`; `security.test.ts` | E2E + Test |
| 11 | Agent tries owner actions and is refused | e2e section 4 (invite, list invites, checkout, downgrade); `security.test.ts` | E2E + Test |

## As the platform admin

| # | Item | How it is verified | Status |
|---|---|---|---|
| 12 | Separate admin login | e2e sections 8-9 (tenant credentials refused on the admin login; admin token refused on tenant routes; tenant token refused on admin routes); `adminPanel.test.ts` | E2E + Test |
| 13 | Every organization with plan, seats, usage, subscription status | e2e section 9; `adminPanel.test.ts`; `AdminDashboardPage.test.tsx` | E2E + Test |
| 14 | One organization: users and recent activity | e2e section 9; `AdminOrgDetailPage.test.tsx` | E2E + Test |
| 15 | Change limits; the change takes effect | e2e section 9 (seat limit raised, invite then allowed; draft limit lowered, draft then stopped) | E2E |
| 16 | Suspend and re-enable an organization; suspended users blocked | e2e section 9 (organization suspension and user suspension; the session is refused on the very next request) | E2E + Test |
| 17 | AI settings (provider, model, on/off) | e2e section 9 (turn off: drafts refused for every org; restore; pick a listed model, the organization sees it on its plan, an unlisted one is refused); `aiDraft.test.ts` (the next draft really uses the chosen model); `AdminAiSettingsPage.test.tsx` (dropdowns) | E2E. The page itself: **Manual** |
| 18 | Recent errors and alerts | e2e section 9 (log read, bad level rejected, the test-alert endpoint) | E2E. Alert delivery was confirmed by the owner (see item 21) |

Also on the admin side, beyond the list: suspend/resume and delete a user,
cancel a pending invite, change roles, set a plan, search users, read and
resolve "contact Deskly" messages. All are in e2e section 9 and in
`adminUserControls.test.ts`.

## As an engineer reading the work

| # | Item | Status |
|---|---|---|
| 19 | One documented command runs it; tests pass | `AGENTS.md` "Running this locally"; the exact test counts of the recorded run are in the verification report |
| 20 | CI on push; deploy only after green | `.github/workflows/ci.yml` runs lint, typecheck, tests and the frontend build, and gates two deploy jobs on both passing. The app is deployed (Vercel frontend, droplet API). The frontend deploys through Vercel's Git integration. The backend deploy job has never run: its four GitHub secrets are not set, so it skips with a notice, and the droplet is updated by hand. **Not checked**: a green GitHub run of the fixed workflow |
| 21 | A server error is logged without secrets and sends **one alert, not a flood** | Built with Sentry. Checked: a 500 is reported exactly once with route pattern, method and ids, never with bodies, headers, emails or ticket text (`errorAlerts.test.ts`, `sentry.test.ts`); a 4xx never alerts; repeats are throttled (1 per error per minute, 20 per minute overall) and Sentry groups the rest into one issue; logging without secrets (`redaction.test.ts`, `security.test.ts`). The admin Errors page has a "Send test alert" button. **Confirmed by the owner on the live site**: the admin "Send test alert" reaches a real Sentry project. **Not checked by me**: who gets the alert email, which is a rule inside Sentry |
| 22 | Notes explain decisions and how each item was checked | `docs/decisions.md`, this file, `docs/verification-report.md` |
| 23 | Tech stack choices and what was ruled out | `docs/decisions.md` (each section lists what was ruled out) |
| 24 | A diagram of how everything interacts | `docs/architecture.md` (system, sign-in, organization scoping, AI draft, Stripe webhook, admin panel) |
| 25 | What was not finished, and why | `docs/decisions.md`, "What is not done" |

Demo data: `npm run --workspace backend prisma:seed` creates a Free-plan
organization (Acme Retail), a Pro-plan one (Globex), tickets, and the platform
admin.

## Security spot-checks (feature 7)

All repeatable. Automated in `backend/test/integration/security.test.ts`,
`backend/test/unit/redaction.test.ts`, and e2e section 8:

- Input validation: bodies, queries and URL ids go through zod; a malformed id is a 404, a bad body a 400.
- Secrets: passwords, refresh tokens and reset tokens stored hashed; no response contains a hash; the audit log never holds a raw secret; request URLs mask invite tokens.
- Headers and CORS: helmet headers, deny-all CSP, no `X-Powered-By`; only the configured origin gets `Access-Control-Allow-Origin`.
- Safe errors: no stack or library detail in a 4xx/5xx body; unknown email and wrong password are indistinguishable.
- Least privilege: agent vs owner actions; tenant vs admin tokens never cross; the role is read from the database on every request, not trusted from the token.
- Brute force: 5 wrong passwords lock the account (e2e section 10).

## What is NOT checked (stated plainly)

- **A real Stripe payment and the webhook upgrade.** Needs a browser, a test
  card and `stripe listen`. Mocked at the SDK boundary in `billing.test.ts`;
  never run end to end by the verification script.
- **The CI deploy job and a green GitHub Actions run.** The app is deployed and the live smoke check passes, but the backend CI deploy has never run (secrets not set) and I have not seen a green run of the fixed workflow on GitHub.
- **The Sentry alert email.** The code path is tested with the SDK mocked, and the owner confirmed the admin "Send test alert" reaches a real Sentry project. Who is emailed is a Sentry-side rule I have not seen.
- **Real email.** None is wired up. Invite links are shown on screen (allowed by the
  brief). Password reset has no link at all: the email is entered, then the new
  password, on one page, which lets anyone who knows an email reset that account
  (decisions #23, demo only; EmailJS would replace it).
- **Anything in a real browser.** UI behavior is covered by Testing Library
  component tests (jsdom), which have no layout engine: visual layout, the
  pinned sidebar, the auto-growing comment box and dialog stacking are checked
  by eye, not by a test.
- **AI draft quality** (only that a draft is produced, counted, limited, and
  never mixes organizations).
- **Load, soak and token expiry in real time.** Refresh logic is unit tested
  with mocked fetch; the contract is exercised live by the e2e script.
- **Accessibility** beyond the roles and labels the component tests use.

## Manual browser walk (about 10 minutes)

Run the app (`npm run dev:backend`, `npm run dev:frontend`) and:

1. `/signup`: create an organization; you land on the dashboard.
2. Sign out, sign in. Click "Forgot your password?", enter the email, and choose a new password on the same page (no email is sent: decisions #23).
3. **Team**: invite someone, open the shown link in a private window, set a password.
4. **Tickets**: create one, open it, change the status, comment. Try the date window and the global search.
5. On a ticket: "Draft reply with AI" shows a confirmation with your monthly usage; confirm, edit, post.
6. **Billing**: Upgrade, pay with `4242 4242 4242 4242` (needs the Stripe keys and `stripe listen`); the plan flips to Pro. Downgrade.
7. **Settings**: change your password (you are signed out); send "Contact Deskly".
8. Sign in as the platform admin (seed login): Organizations, Users, Errors, Messages, AI settings. Open an organization; suspend and delete a user; cancel an invite.
9. Leave a page open for 16 minutes, then click something: you stay signed in (silent refresh).
