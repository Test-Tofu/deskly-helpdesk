# Decisions

Running log of judgment calls made while building Deskly, what was ruled
out, and why. This is the primary source for the brief's required write-up
("your tech stack, and why" / "what you cut, and why").

## Stack

- **Frontend:** React + Vite + TypeScript, Tailwind for styling (blue/white
  theme). Given — not re-litigated here.
- **Backend:** Node.js + TypeScript + Fastify, Prisma as the ORM, Postgres.
  Considered NestJS (more structure, more boilerplate for a project this
  size with one developer) and Express (fine, but Fastify's built-in schema
  validation hooks and materially better throughput cost nothing extra to
  adopt). Fastify won: it's vanilla enough, fast, and its plugin model
  (`@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit`) covers most of
  feature 7 without hand-rolled middleware.
- **Database:** Postgres in a Docker container on Sam's own DigitalOcean
  droplet (same host as the backend), not Supabase. Considered Supabase —
  rejected because the backend was already going on a droplet Sam pays for
  regardless, so Supabase would add a second infrastructure dependency and
  a vendor-specific auth/API surface to explain in this write-up, for no
  cost or operational benefit. `brief/hosting.md` asks for free-tier hosting
  "please do not spend money" — the droplet is a deliberate exception,
  flagged here per that instruction, because Sam already owns it and wants
  full control for this submission.
- **Password hashing:** Argon2id (OWASP's current recommended default),
  not bcrypt. Memory-hard, resists GPU/ASIC cracking better than bcrypt at
  comparable settings. The `argon2` npm package ships prebuilt native
  binaries for the common platforms, so it doesn't require a local
  compiler toolchain in dev.

## 1. Tenant users and platform admins are different models, not one role enum

`User.role` is `OWNER | ADMIN | AGENT` — org-scoped. `PlatformAdmin` is a
completely separate table with no `organizationId` and no `OrgRole`.

Considered: one `User` table with a platform-level `role: "platform_admin"`
value alongside the org roles. Rejected:

- `definition-of-done.md` #12 requires the admin login to be "separate from
  customer logins" — a shared table turns that into a runtime check (easy
  to miss on one route) instead of a structural fact enforced by the type
  system and by using a different JWT secret per token family.
- The org role list already needs a value literally named `ADMIN` (owner /
  admin / agent per the feature list). Reusing "admin" for the platform
  role too is a naming collision that confuses every future reader of a
  log line, an error message, or a support ticket about "the admin role."
- JWTs for the two carry different secrets AND a different `typ` claim
  (`backend/src/auth/jwt.ts`), so a tenant token can never be replayed
  against an admin route even if a route forgets its guard — the verify
  step itself rejects the wrong claim shape. Belt and suspenders.

## 2. Login disambiguation by organization slug

`definition-of-done.md` #10 requires "a second signup stays completely
separate from the first," which means the same email can belong to two
different organizations (each is an independent `User` row; `email` is
unique only `@@unique([organizationId, email])`, not globally unique).

That makes plain `email + password` login ambiguous when one email exists
in more than one org. Considered:

- **Global email uniqueness** (one email = one account, org membership is
  separate) — rejected: this is the Slack/Zendesk multi-workspace model and
  is architecturally heavier (a membership table, org-switcher UI) than this
  project's scope justifies, and it doesn't match "a second signup stays
  completely separate" as literally as a fully independent `User` row does.
- **Require an org slug/subdomain up front, always** — rejected as the
  default: it adds a step to the common case (one email, one org) to solve
  a problem that most logins don't have.

Landed on: `POST /auth/login` tries `email + password` alone; if exactly
one `User` row matches, login proceeds. If more than one org has that
email registered, the API returns `409` with the list of
`{slug, name}` candidates and asks the client to resend the request with
`organizationSlug` set. One extra round trip, only when the ambiguity
actually exists.

## 3. Multitenancy enforcement at the Prisma client, not per-route `where` clauses

`forOrg(organizationId)` (`backend/src/db.ts`) returns a Prisma Client
Extension that forces `organizationId` into every read/write against
tenant-scoped models, overriding whatever the caller passed.

Considered: trusting every route handler to remember
`where: { organizationId }`. Rejected — that's one missed line in one
route away from a cross-tenant data leak, and the whole point of feature 2
is that this must never happen. Making the *client itself* incapable of an
unscoped tenant query removes an entire class of mistake rather than
relying on code review to catch it every time.

Row-level security (Postgres `RLS` policies) was also considered as a
belt-and-suspenders second layer. Deferred — worth adding once the ticket
feature lands and there's a second call site to actually see RLS pay for
itself; noting it here so it isn't forgotten.

## 4. What was cut this round

Scope for this pass: Docker Postgres, JWT auth (signup/login/refresh/logout/
password reset), multitenancy enforcement at the data layer, platform admin
login + a working subset of the admin panel (list orgs, view one org,
change plan limits, suspend/re-enable, view recent errors), lockout +
rate-limiting, structured/redacted logging, and the full unit + integration
test suite for all of the above.

Cut, deliberately, for later rounds (not forgotten — tracked here per the
brief's "what you cut, and why"):

- **Invite flow** (feature 2's "owners and admins can invite people").
  `Invite` model already exists in the schema; the route and email-link UX
  don't exist yet. Cut because it depends on tickets existing first to be
  demo-able meaningfully, and the brief's own ordering puts auth before it.
- **Tickets and comments** (feature 3) — next round.
- **AI drafts** (feature 4) and **Stripe billing** (feature 5) — depend on
  tickets existing first.
- **Alerting on 5xx** (feature 11's "sends one alert, not a flood") — the
  audit-log side of this is done (`recordEvent`, `/admin/errors`); the
  actual outbound alert (Sentry, see the note below) isn't wired up yet.
- **CI's deploy job** is a placeholder (`.github/workflows/ci.yml`) — real
  once Vercel + droplet hosting exist to deploy to.
