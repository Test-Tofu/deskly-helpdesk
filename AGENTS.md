# AGENTS.md

See `README.md` for what to build, and `docs/decisions.md` for why things are
the way they are — read that before changing auth, tenancy, or the data model.

## Running this locally

```bash
cp .env.example .env                        # docker-compose vars
cp backend/.env.example backend/.env        # fill in 4 JWT secrets: openssl rand -base64 48 (x4, never reuse one)
cp frontend/.env.example frontend/.env      # VITE_API_URL — defaults to localhost:4000, fine as-is for local dev
npm install                                 # installs both workspaces
npm run dev:db                              # starts Postgres in Docker
npm run --workspace backend prisma:migrate
npm run --workspace backend prisma:seed     # demo org, pro org, platform admin — see prisma/seed.ts for the logins
npm run dev:backend                         # http://localhost:4000
npm run dev:frontend                        # http://localhost:5173 — login page lives at /login
```

## Non-negotiable rules for this codebase

These exist because getting them wrong is a security bug, not a style
preference. Follow them exactly; if a change seems to require breaking one,
stop and ask rather than quietly bending it.

1. **Tenant data access goes through `forOrg(organizationId)` (`backend/src/db.ts`), never `rawDb` directly.**
   `rawDb` (the unscoped Prisma client) may only be touched from `backend/src/admin/*` (the platform admin panel, which legitimately needs cross-org access) and from infrastructure code (signup, migrations, the seed script). If you're writing a tenant-facing route and you catch yourself typing `rawDb.ticket.findMany(...)`, stop — use `forOrg(req.tenantUser.organizationId).ticket.findMany(...)` instead. This is the single mechanism that makes "one organization can never see another's data" (feature 2) true by construction. See the big comment block in `backend/src/db.ts` for how the scoping extension works.

2. **A row looked up by an id that came from a URL param or request body must be re-checked against the caller's organizationId before you trust it.** Use `findOwnedOrNull()` (`backend/src/db.ts`) for this. An attacker can put any UUID in `/tickets/:id` — the id alone proves nothing about ownership.

3. **Tenant auth and platform-admin auth are two separate systems, by design — never merge them.** Separate Prisma models (`User` vs `PlatformAdmin`), separate JWT secrets and a `typ` claim on every token (`backend/src/auth/jwt.ts`), separate middleware (`authenticate.ts` vs `authenticateAdmin.ts`). If a task seems to need "a user who is also a platform admin," that's a sign to re-read `docs/decisions.md` #1, not to add an `isAdmin` boolean to `User`.

4. **Every route handler validates its input with a Zod schema before touching the database.** Schemas live next to the routes that use them (`backend/src/auth/schemas.ts`, etc). Do not hand-roll a check that a Zod schema already expresses more precisely.

5. **Never log or persist a raw secret.** Passwords, JWTs, and refresh tokens are hashed before they ever reach the database (`backend/src/auth/password.ts`), and the logger/audit-log redaction in `backend/src/lib/logger.ts` exists so a stray `console.log(req.body)` doesn't leak one anyway — but don't rely on the redaction as your only line of defense. If you add a new sensitive field name, add it to both `REDACTED_PATHS` and `SENSITIVE_KEYS` in that file.

6. **Error responses to the client are generic; detail goes to `recordEvent()` (`backend/src/lib/auditLog.ts`), not to the response body.** The centralized error handler in `backend/src/app.ts` is the only place that decides what a 5xx looks like to a caller — don't add a `catch` block elsewhere that reformats an error for the client.

7. **Any route that checks a password (login, admin login) must go through the lockout logic in `backend/src/auth/lockout.ts` and must compare against a precomputed decoy hash on the "no such account" path.** This is what makes "no such email" and "wrong password" indistinguishable by both message and timing.

## Tests

- `npm run test:backend:unit` — pure functions, no database, must stay under a couple of seconds. Run this before every commit.
- `npm run test:backend:integration` — real Fastify app + real Postgres (`db:test:up` first, or let CI's service container handle it). This is what actually proves multitenancy isolation and the auth flows end to end; see `backend/test/integration/`.
- `npm run test --workspace frontend` — component tests (Testing Library) + unit tests for `src/lib/api.ts` and `src/lib/tokens.ts`. The API client tests assert the exact response shapes `backend/src/auth/routes.ts` returns for every status code (200/401/403/409/429/400) — if a backend response shape changes, the matching case in `frontend/src/lib/api.ts` and its test must change in the same commit, not after someone notices the UI silently stopped handling it.
- CI (`.github/workflows/ci.yml`) runs lint + typecheck + tests (+ build for the frontend) for both workspaces on every push — it's an npm workspaces repo with one root `package-lock.json`, so every CI step runs `npm ci` at the repo root and scopes into a workspace with `--workspace`, never `npm ci` inside `backend/` or `frontend/` directly (there's no lockfile there to find). Deploy only runs on `main` after both jobs are green.
- For a full manual pass against the running app (not just the test suite), see `docs/qa-checklist.md` and the `/verify-e2e` skill below.

## Skills and conventions for an AI agent working in this repo

- `.claude/skills/verify-e2e/SKILL.md` — the repeatable procedure for checking the running app end to end against `docs/qa-checklist.md`. Invoke it (`/verify-e2e`) instead of re-deriving a QA pass from scratch each time.
- `docs/decisions.md` is a running log of judgment calls (multitenancy model, platform-admin separation, login disambiguation, password hashing choice, etc.) and what was ruled out. Add to it, in the same commit, whenever you make a decision a future reader would otherwise have to reverse-engineer from the diff — this is also most of what the brief's required write-up draws from.
- When adding a feature from `brief/features.md`, check `brief/definition-of-done.md` for exactly what a reviewer will try, and write the integration test that proves that specific scenario — not a looser approximation of it.
- **Every logged-in page is wrapped in `<AppShell>` (`frontend/src/components/AppShell.tsx`), not built standalone.** A new tenant-facing page adds one entry to `dashboardNavItems`; a new admin page adds one to `adminNavItems` (both in `frontend/src/components/Sidebar.tsx`) — don't hand-roll another sidebar or duplicate the logout/settings/admin-link logic that already lives there.
