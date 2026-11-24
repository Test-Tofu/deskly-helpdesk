# AGENTS.md

See `README.md` for what to build, and `docs/decisions.md` for why things are
the way they are — read that before changing auth, tenancy, or the data model.

## Running this locally

```bash
npm install
npm run setup     # env files + 4 fresh JWT secrets, Postgres in Docker, migrations, demo data (safe to re-run)
npm run dev       # API http://localhost:4000 and web http://localhost:5173 (login page is /login)
npm test          # test database up, backend unit + integration, frontend
```

`scripts/setup-local.mjs` and `scripts/dev.mjs` do the work. The manual steps they
replace, if you want them one at a time: copy the three `.env.example` files
(`.env`, `backend/.env`, `frontend/.env`), put four distinct secrets from
`openssl rand -base64 48` in `backend/.env`, then `npm run dev:db`,
`npm run --workspace backend prisma:migrate:deploy`,
`npm run --workspace backend prisma:seed`, `npm run dev:backend`,
`npm run dev:frontend`. Blank optional keys (`GEMINI_API_KEY`, `STRIPE_*`,
`SENTRY_DSN`) are treated as unset. The seed prints the demo logins.

## Non-negotiable rules for this codebase

These exist because getting them wrong is a security bug, not a style
preference. Follow them exactly; if a change seems to require breaking one,
stop and ask rather than quietly bending it.

1. **Tenant data access goes through `forOrg(organizationId)` (`backend/src/db.ts`), never `rawDb` directly.**
   `rawDb` (the unscoped Prisma client) may only be touched from `backend/src/admin/*` (the platform admin panel, which legitimately needs cross-org access) and from infrastructure code (signup, migrations, the seed script). If you're writing a tenant-facing route and you catch yourself typing `rawDb.ticket.findMany(...)`, stop — use `forOrg(req.tenantUser.organizationId).ticket.findMany(...)` instead. This is the single mechanism that makes "one organization can never see another's data" (feature 2) true by construction. See the big comment block in `backend/src/db.ts` for how the scoping extension works.

2. **A row looked up by an id that came from a URL param or request body must be re-checked against the caller's organizationId before you trust it.** Use `findOwnedOrNull()` (`backend/src/db.ts`) for this. An attacker can put any UUID in `/tickets/:id` — the id alone proves nothing about ownership.

3. **Tenant auth and platform-admin auth are two separate systems, by design — never merge them.** Separate Prisma models (`User` vs `PlatformAdmin`), separate JWT secrets and a `typ` claim on every token (`backend/src/auth/jwt.ts`), separate middleware (`authenticate.ts` vs `authenticateAdmin.ts`). If a task seems to need "a user who is also a platform admin," that's a sign to re-read `docs/decisions.md` #1, not to add an `isAdmin` boolean to `User`.

4. **Every route handler validates its input with a Zod schema before touching the database.** Schemas live next to the routes that use them (`backend/src/auth/schemas.ts`, etc). Do not hand-roll a check that a Zod schema already expresses more precisely.

5. **Never log or persist a raw secret.** Passwords, JWTs, and refresh tokens are hashed before they ever reach the database (`backend/src/auth/password.ts`), and the logger/audit-log redaction in `backend/src/lib/logger.ts` exists so a stray `console.log(req.body)` doesn't leak one anyway — but don't rely on the redaction as your only line of defense. If you add a new sensitive field name, make sure it matches `SENSITIVE_KEY_PATTERN` (substring match, case-insensitive) and add it to `REDACTED_PATHS` in that file.

6. **Error responses to the client are generic; detail goes to `recordEvent()` (`backend/src/lib/auditLog.ts`), not to the response body.** The centralized error handler in `backend/src/app.ts` is the only place that decides what a 5xx looks like to a caller — don't add a `catch` block elsewhere that reformats an error for the client.

7. **Any route that checks a password (login, admin login) must go through the lockout logic in `backend/src/auth/lockout.ts` and must compare against a precomputed decoy hash on the "no such account" path.** This is what makes "no such email" and "wrong password" indistinguishable by both message and timing.

8. **A user's current state is checked in the database on every request, never trusted from the token.** `backend/src/middleware/authenticate.ts` re-reads the user (suspended, role) and the organization (suspended) each time, so suspending or deleting a user, or demoting a role, takes effect on the very next request, not when the 15-minute access token expires. Do not read `role` or `organizationId` out of JWT claims in a handler; use `req.tenantUser`.

9. **A seat is an active user; limits are enforced where the thing is taken, under `withOrgLock()`.** Pending invites do not count (`countSeatsInUse`). The seat check runs at invite creation and again at accept time; the AI-draft quota is reserved under the same lock before the model is called and refunded if the call fails. Any new limit follows that shape: check-and-take inside one `withOrgLock`, never check then act.

10. **Every URL param is validated too.** Use `idParamSchema` / `tokenParamSchema` from `backend/src/lib/params.ts` (a non-uuid id answers 404). No `req.params as { ... }` casts, no `req.body as` / `req.query as`. The only exception is the Stripe webhook's raw body, which must be verified by signature, not parsed.

11. **AI drafts: ticket text is untrusted, and no prompt or ticket content is ever logged.** All model calls go through `backend/src/ai/` (provider interface, prompt builder, usage predicate). Provider errors are logged by HTTP status only (the response body can echo the prompt). The draft is returned as editable text and never posted automatically. A new AI feature reuses `countedDraftsWhere()` so enforcement, the billing page and the admin view can never disagree.

12. **Deleting a user must not delete history.** `Ticket.createdBy` and `Comment.author` are nullable with `onDelete: SetNull`, and the UI renders a null author as "Deleted user". Any new table that references a user either follows that rule or cascades deliberately; never a bare required foreign key to `User`.

13. **Anything that leaves the server as an error report or a log line is scrubbed.** Sentry is initialised in `backend/src/lib/sentry.ts` with every automatic collection (headers, cookies, bodies, user info, local variables, DB query data) switched OFF, and every event passes `scrubEvent`. Report 5xx only through `captureServerError` (called from the central error handler), with the route PATTERN and ids, never a raw URL, email or ticket text. Strings that go to the audit log or Sentry pass `scrubString`. A new third-party SDK needs the same audit of its default data collection before it is added.

## Frontend rules

14. **Every authenticated API call goes through `fetchWithAuth` (`frontend/src/lib/session.ts`).** It sends the newest stored token, refreshes silently on a 401 (single flight, cross-tab safe) and retries once. Do not call `fetch` with a Bearer header yourself, and do not hand-roll another `authedFetch`. It also sends `Content-Type: application/json` only when there is a body: the server answers 400 to a body-less request that claims JSON, which once broke AI drafts, invite revoke and checkout.

15. **Turn a failed call into a sentence with `describeError()` (`frontend/src/lib/errors.ts`)**, so an expired session reads "Your session has expired" instead of the page's generic failure text.

16. **Destructive or costly actions ask first** with `<ConfirmDialog>` (`frontend/src/components/ConfirmDialog.tsx`): deleting a user, spending an AI draft.

17. **Browser error reporting strips URLs.** `frontend/src/lib/sentry.ts` removes query strings and fragments from every URL before it is sent, because `/reset-password?token=` and `/accept-invite?token=` are credentials. `<AppErrorBoundary>` wraps the app so a render crash shows a message instead of a blank page.

## Database changes

Migrations are hand-written SQL (`prisma migrate dev` is interactive and unusable here), applied with `migrate deploy`. The integration tests build their database with `db push`, so **a green test run does not prove a migration is right**. After writing one, apply it and confirm it matches the schema exactly:

```bash
npm run --workspace backend prisma:migrate:deploy
cd backend && npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script   # must print "This is an empty migration."
```

See the `schema-change` skill.

## Tests

- `npm run test:backend:unit` — pure functions, no database, must stay under a couple of seconds. Run this before every commit.
- `npm run test:backend:integration` — real Fastify app + real Postgres (`db:test:up` first, or let CI's service container handle it). This is what actually proves multitenancy isolation and the auth flows end to end; see `backend/test/integration/`.
- `npm run test --workspace frontend` — component tests (Testing Library) + unit tests for the API clients, `src/lib/session.ts` (silent refresh) and `src/lib/tokens.ts`. The API client tests assert the exact response shapes `backend/src/auth/routes.ts` returns for every status code (200/401/403/409/429/400) — if a backend response shape changes, the matching case in `frontend/src/lib/api.ts` and its test must change in the same commit, not after someone notices the UI silently stopped handling it.
- CI (`.github/workflows/ci.yml`) runs lint + typecheck + tests (+ build for the frontend) for both workspaces on every push — it's an npm workspaces repo with one root `package-lock.json`, so every CI step runs `npm ci` at the repo root and scopes into a workspace with `--workspace`, never `npm ci` inside `backend/` or `frontend/` directly (there's no lockfile there to find). Deploy only runs on `main` after both jobs are green.
- `npm run verify:e2e` — drives the RUNNING API (about two minutes, creates timestamped data) and prints what passed and what it does not check. This, not the test suite, is the evidence for the definition of done. See `docs/qa-checklist.md` and the `/verify-e2e` skill below. Add a check to `scripts/verify-e2e.sh` and a row to the checklist in the same commit as any new route or feature.
- `backend/test/integration/security.test.ts` and `backend/test/unit/redaction.test.ts` are the repeatable proof of feature 7 (validation, headers, CORS, safe errors, least privilege, secrets out of logs). A change that touches auth, logging or headers extends them.
- Windows note: a running dev server holds Prisma's query engine DLL open, so `prisma generate` and `npm ci` fail with EPERM until the backend and frontend dev servers are stopped.

## Skills and conventions for an AI agent working in this repo

- `.claude/skills/new-tenant-route/SKILL.md` — the checklist for adding a tenant-facing API route (scoping, validation, roles, tests). Use it instead of copying a nearby route from memory.
- `.claude/skills/schema-change/SKILL.md` — how to change the Prisma schema and write and verify a migration.
- `.claude/skills/verify-e2e/SKILL.md` — the repeatable procedure for checking the running app end to end against `docs/qa-checklist.md`. Invoke it (`/verify-e2e`) instead of re-deriving a QA pass from scratch each time.
- `docs/decisions.md` is a running log of judgment calls (multitenancy model, platform-admin separation, login disambiguation, password hashing choice, etc.) and what was ruled out. Add to it, in the same commit, whenever you make a decision a future reader would otherwise have to reverse-engineer from the diff — this is also most of what the brief's required write-up draws from.
- Deploy setup and the CI secrets are in `docs/deploy.md`; how the parts fit together is `docs/architecture.md`.
- When adding a feature from `brief/features.md`, check `brief/definition-of-done.md` for exactly what a reviewer will try, and write the integration test that proves that specific scenario — not a looser approximation of it.
- **Every logged-in page is wrapped in `<AppShell>` (`frontend/src/components/AppShell.tsx`), not built standalone.** A new tenant-facing page adds one entry to `dashboardNavItems`; a new admin page adds one to `adminNavItems` (both in `frontend/src/components/Sidebar.tsx`) — don't hand-roll another sidebar or duplicate the logout/settings/admin-link logic that already lives there.
