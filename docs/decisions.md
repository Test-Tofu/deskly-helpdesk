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

## 4. Frontend login: token storage, and the organization-picker UI

The login page stores `accessToken`/`refreshToken` in `localStorage`
(`frontend/src/lib/tokens.ts`), not an httpOnly cookie. This is a real
trade-off, not an oversight: `POST /auth/login` returns tokens in the JSON
response body (see `backend/src/auth/routes.ts`), not as a `Set-Cookie`
header, so there is currently nowhere else on the client to put them.
`localStorage` is readable by any script running on the page, which is a
real XSS exposure a cookie-based design avoids. Accepted for now because
changing it means the backend issuing `Set-Cookie` with `httpOnly`,
`secure`, `sameSite` instead of a JSON field — a backend contract change,
not a frontend-only fix — and is listed under "what was cut" below as the
upgrade path if this goes further than a take-home submission.

The 409 "this email belongs to more than one organization" response (see
decision #2) gets its own screen state — a list of organizations to choose
from — rather than being folded into the generic error `Alert`, because
it isn't an error: the credentials were correct, the request just needs
one more piece of information. Treating it as an error and asking the
user to retype their password would be a worse experience for a case the
backend already handles gracefully.

## 5. One login page, two backend auth systems behind it

`/login` tries the tenant credential check first (`POST /auth/login`). If
and only if that comes back "wrong credentials" — not locked, not
suspended, not an ambiguous-organization match, each of which already
proves the email belongs to a real tenant account — it quietly tries the
platform-admin check too (`POST /admin/auth/login`). Whichever succeeds
decides where the user lands (`/` vs `/admin`), via a `kind: "tenant" |
"admin"` tag stored alongside the tokens (`frontend/src/lib/tokens.ts`).

This was a direct instruction ("allow an admin to login with the same
login page"), and the constraint it had to respect is decision #1: the
backend's tenant/admin separation stays completely intact — two
different endpoints, two different token families, no shared table or
role. Only the frontend gained a sequential try-both step. Considered
merging the two into one backend endpoint that checks both tables —
rejected outright, it's exactly the collapse decision #1 exists to
prevent, for a convenience that a frontend-only fallback gets for free.

One accepted leak: if the admin check specifically returns "locked out,"
the UI shows that (so the actual admin knows why they're locked out)
rather than the generic message — which does reveal that email belongs
to an admin account. Accepted because there are only ever a handful of
admin accounts and the alternative (hiding lockout state from the one
person who needs to see it) is a worse trade for a low-value signal.

Gap: there's no `GET /admin/me`, so restoring an admin session on page
reload (`pingAdminSession()` reusing `GET /admin/organizations` just to
check the token still verifies) can't recover the admin's email —
`AdminDashboardPage` shows a blank "Signed in as platform admin" until a
real login happens in that browser session. Listed under "what was cut."

## 6. Sidebar shared between the tenant and admin shells

One `Sidebar` component (`frontend/src/components/Sidebar.tsx`), wrapped
by `AppShell`, renders every logged-in page for BOTH account kinds —
the "normal pages" list at the top is passed in as `navItems`
(`dashboardNavItems` vs `adminNavItems`), so a tenant page and an admin
page look consistent without being the same route tree.

`/settings` is a single shared route, reachable by either kind, backed
by a new `RequireAuth kind="any"` mode (requires *some* session, not a
specific one) — otherwise the Settings button would need its own
`/admin/settings` duplicate for no actual settings yet to differ on.

**Revised:** the sidebar originally also showed an "Admin" shortcut on
the tenant shell, reasoned as a harmless convenience — clicking it as a
non-admin just bounces to `/login` via `RequireAuth`'s existing kind
check, so no *access* was ever at risk. Removed on explicit instruction
("organizations should not be able to see the admin button"), and in
hindsight the right call on its own terms, not just because it was
asked for: a customer-facing surface shouldn't hint that an admin portal
exists at all. Knowing `/admin` is a real route you could try
credentials against is information a customer gains for free from a
button that was never going to let them in anyway — no reason to hand
that over. The button is gone outright (not hidden behind a prop) so
there's no toggle left that could get flipped back on by accident.

## 7. Visual pass: filling the layout instead of one centered box

Every logged-in page previously centered a single small card in an
otherwise empty page — functional, but not what "modern SaaS dashboard"
looks like, and explicitly called out as too sparse. Added shared
`PageHeader`, `StatCard`, and `Badge` components
(`frontend/src/components/`) so `DashboardPage` and `AdminDashboardPage`
use the available width (a stat-card row + a real content card/table)
instead of leaving it blank. `LoginPage` gained a split layout — a brand
panel on the left (hidden below the `lg` breakpoint, where there's no
width to spare) instead of a lone box floating in white space.

No behavior changed: same routes, same auth logic, same data. Not worth
new tests on its own — the existing test suite already exercises every
page's actual behavior through the new markup and still passes unchanged,
which is the right signal for a presentational-only pass.

## 8. Tickets: Jira-shaped, scoped exactly like everything else

Feature 3 ("create, list, view, update tickets, and add comments") was
already in the schema from round one; this round built the routes and
the UI. Two additions beyond the original brief, both because the ask
was explicitly "make it similar to JIRA":

- **`priority`** (LOW/MEDIUM/HIGH/URGENT) and **`assignedToUserId`**
  (nullable — unassigned is a normal state, not missing data) on
  `Ticket`. A board without priority or an owner per card doesn't read
  as Jira-like no matter how the columns are styled.
- **`GET /tickets/assignable-users`** — scoped narrowly to "who can this
  ticket be assigned to," not a general `/users` listing endpoint. There
  is no team/members page yet to justify that broader surface; this is
  the one place today that needs any list of an org's teammates at all,
  and it's trivial to widen later if a members page lands.

No new isolation mechanism was needed: ticket routes use `forOrg()` and
`findOwnedOrNull()` exactly like every other tenant-scoped route
(decision #3). `Comment` still has no `organizationId` column — adding
one checks the ticket belongs to the org first (`findOwnedOrNull`), then
treats the now-trusted `ticketId` as the only scoping a comment needs.
Verified against the real database, not just mocked tests: a
cross-organization `GET /tickets/:id` and a cross-organization
`POST /tickets/:id/comments` both return 404 with zero comment rows
created, confirmed with live curl calls against the seeded dev database
before any frontend code was written.

No drag-and-drop on the board — status changes happen via a dropdown on
the ticket detail page. A full drag-and-drop Kanban is real engineering
(optimistic updates, reordering, touch support) for a visual flourish
the feature list never asked for; the column layout is what makes it
read as Jira-like, not the drag interaction.

## 9. What was cut this round

Scope for this pass: Docker Postgres, JWT auth (signup/login/refresh/logout/
password reset), multitenancy enforcement at the data layer, platform admin
login + a working subset of the admin panel (list orgs, view one org,
change plan limits, suspend/re-enable, view recent errors), lockout +
rate-limiting, structured/redacted logging, the full unit + integration
test suite for all of the above, the customer login page + a minimal
authenticated landing page wired to it, letting the same login page fall
back to admin credentials and a minimal admin landing page listing
organizations, a shared sidebar/navigation shell for every logged-in
page, and (this round) tickets end to end — create/list/view/update,
comments, a Jira-style board with priority and assignment, all scoped to
the organization exactly like everything else.

Cut, deliberately, for later rounds (not forgotten — tracked here per the
brief's "what you cut, and why"):

- **Invite flow** (feature 2's "owners and admins can invite people").
  `Invite` model already exists in the schema; the route and email-link UX
  don't exist yet.
- **AI drafts** (feature 4) and **Stripe billing** (feature 5) — now that
  tickets exist, these are next.
- **Alerting on 5xx** (feature 11's "sends one alert, not a flood") — the
  audit-log side of this is done (`recordEvent`, `/admin/errors`); the
  actual outbound alert (Sentry, see the note below) isn't wired up yet.
- **CI's deploy job** is a placeholder (`.github/workflows/ci.yml`) — real
  once Vercel + droplet hosting exist to deploy to.
- **Signup page.** Only the customer login page (and, since this round,
  the admin login fallback on it) was asked for. The signup route exists
  and is tested; it's just not wired up to a page yet.
- **`GET /admin/me`.** The admin dashboard's "signed in as ___" can't show
  the admin's email after a page reload because there's no endpoint to
  fetch it from — only right after a fresh login, when the login
  response itself carries it. See decision #5.
- **The rest of the admin panel** (change plan limits, suspend/re-enable,
  recent errors). The admin landing page only lists organizations — the
  backend routes for the others already exist and are tested
  (`backend/src/admin/routes.ts`); none have a page yet.
- **A real settings page.** `/settings` is a placeholder (decision #6) —
  nothing exists yet for either account kind to actually configure.
- **Drag-and-drop on the ticket board, ticket deletion, labels/tags, a
  team-members page, and board-side pagination.** The board fetches up
  to 100 tickets per load (decision #8) — fine at demo scale, not
  something a growing org should rely on; `GET /tickets` already
  supports `limit`/`offset` server-side, only the UI doesn't use them
  yet.
- **httpOnly-cookie token storage** (see decision #4) — the backend would
  need to set `Set-Cookie` instead of returning tokens in the JSON body.
  Worth doing before this goes to a real production audience; not worth
  a backend contract change for a take-home submission's login page.
- **Vercel SPA rewrite config.** `BrowserRouter` client-side routes
  (`/login`, `/`) work today because Vite's dev server falls back to
  `index.html` for any path automatically. A static Vercel deploy of the
  `frontend/dist` build needs an explicit rewrite (`vercel.json`: all
  paths → `/index.html`) or a direct link to `/login` 404s in production.
  Not done yet because hosting itself isn't wired up — flagged here so
  it isn't forgotten when it is.
