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

## 9. Invites: token-based, seat-enforced, OWNER can grant ADMIN, ADMIN cannot

> **Updated 2026-11-22 (see #16).** Two parts of this section no longer hold:
> there is no org-scoped ADMIN role (an owner invites AGENTS only, see #11), and
> **pending invites no longer count as seats**; a seat is an active user.
> The reasoning below about counting pending invites is kept because it explains
> the race that the new accept-time check still has to prevent.

Feature list item 3 ("owners and admins can invite people to their
organization"), gated by `Organization.seatLimit` (feature 5's "3 seats"
free / "25 seats" pro). A few choices worth explaining:

- **Token-based, not owner-sets-a-password.** An owner/admin enters an
  email + role, the backend generates an opaque token (same
  `generateOpaqueToken()`/hash-at-rest pattern as password reset,
  `backend/src/auth/password.ts`), and the invitee visits
  `/accept-invite?token=...` to set their *own* password. An owner typing
  in a password for someone else is a bad habit worth not building a UI
  for, even internally. No email provider exists yet (same gap as password
  reset — `env.EMAIL_DELIVERY`), so the link is returned directly in the
  API response and shown on screen (`devInviteLink`) instead of silently
  dropped.
- **A seat counts a pending invite, not just a user.** Without that, an
  owner at a 3-seat limit could send five invites in one batch (each
  individually under the limit) and have all five accepted, overselling
  the plan the moment the second one lands. `countSeatsInUse()`
  (`backend/src/invites/routes.ts`) counts `users + pending unexpired
  invites`, and the check runs again at *accept* time too — the limit
  could have been lowered, or another invite accepted, in the time
  between an invite being sent and opened.
- **The seat check and the write are inside one locked transaction, not
  two separate reads.** Caught in review, not guessed at: the first draft
  ran `countSeatsInUse()` then `invite.create()`/`user.create()` as two
  separate statements, which is a check-then-act race — two concurrent
  `POST /invites` for the same org's last open seat (or two concurrent
  submits of the same invite email) could both read "room available"
  before either commits, overselling the seat or creating duplicate
  pending invites. Fixed with `withOrgLock()`: every seat-affecting
  request for one organization runs inside a transaction holding a
  Postgres advisory lock (`pg_advisory_xact_lock(hashtext(organizationId))`)
  for that org, so the count-then-write is atomic against every other
  request for the same org. Regression tests fire 5 concurrent invites at
  a 1-seat opening and 5 concurrent invites at the same email, asserting
  exactly one of each wins; a third fires two concurrent accepts of the
  *same* token and asserts exactly one user gets created, not two
  colliding on the `User` unique constraint.
- **OWNER can invite ADMIN; ADMIN can only invite AGENT.** Not in the zod
  schema (it depends on who's calling) — enforced in the route handler.
  Letting an ADMIN mint another ADMIN is an unnecessary privilege-
  escalation path for a role the brief only ever describes as "owner or
  admin" acting together, never admin-over-admin.
- **No invite for OWNER.** An organization gets exactly one owner, at
  signup. Transferring ownership isn't in the feature list; not built.
- **No resend.** Revoking and re-inviting is one extra click and reuses
  the exact same create/delete routes, instead of a third endpoint whose
  only job is "delete this one and make a new one."
- **The Team page is visible to every role, the invite/revoke controls are
  owner/admin-only.** An agent can usefully see who their teammates are;
  they just can't add or remove them. The backend refuses those actions
  with 403 regardless of what the frontend shows — the frontend gating is
  about not offering a button that would fail, not the actual enforcement.

## 10. Stripe billing: self-serve signup stays free, checkout is an in-app upgrade

Feature list item 5. The first design on the table (pay first, platform
admin manually provisions a login, emails the owner their credentials) was
rejected before building anything — it removes self-serve signup entirely,
and definition-of-done.md #1 is "sign up as a new user, and get a new
organization," tried by the reviewer directly. Shipped instead:

- **Signup is unchanged and still free.** Every new organization lands on
  FREE (schema defaults: 3 seats, 50 AI drafts/month — `prisma/schema.prisma`,
  matching the feature list exactly). No payment gate before an owner can
  use the app at all.
- **Upgrade is a button on `/billing`, not a precondition for having an
  account.** `POST /billing/checkout-session` creates (or reuses) a Stripe
  Customer and starts a real Stripe Checkout Session (test mode) for the
  one PRO-plan recurring Price, then redirects the browser there. Owner/
  admin-only (definition-of-done.md #11), same `requireRole()` pattern as
  invites.
- **The webhook is the source of truth for anything that happens on
  Stripe's own page — downgrade is different, and goes through the
  response Stripe just gave us.** `checkout.session.completed` (via
  `POST /billing/webhook`) is what actually flips an org to PRO — the
  success redirect alone proves nothing (anyone can open that URL; only a
  verified webhook event proves Stripe actually confirmed payment).
  `customer.subscription.updated`/`.deleted` keep `subscriptionStatus` in
  sync with Stripe's own view (a failed card, a dunning-cycle cancellation)
  independent of anything our frontend does. Downgrade, by contrast, is an
  action WE initiate (`POST /billing/downgrade`) — by the time
  `stripe.subscriptions.cancel()` returns, we already hold Stripe's
  authoritative confirmation, so the route updates the organization in that
  same request instead of making the owner wait on an async webhook
  round-trip for their own button click. The later `customer.subscription.
  deleted` webhook for that same cancellation is a harmless no-op resync.
- **Webhook signature verification needs the raw request body, not
  Fastify's parsed JSON.** `POST /billing/webhook` is registered inside its
  own `app.register()` with a dedicated `addContentTypeParser` that keeps
  the body as a `Buffer` — scoped to that one route's encapsulation
  context, same reasoning as every other `app.register()` boundary in this
  codebase (`backend/src/app.ts`), so no other route's JSON body parsing is
  affected.
- **The seat-limit/duplicate-invite race the invites feature already fixed
  (decision #9) has no billing equivalent to re-litigate here** — plan
  upgrades/downgrades aren't check-then-act against a shared counter the
  way seats are; each organization's plan row is updated by its own id,
  and Stripe's subscription id is `@unique` on `Organization` so two orgs
  can never be mapped to the same subscription even under a webhook race.
- **Stripe test mode throughout**, per the feature list's explicit
  allowance. `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`/
  `STRIPE_PRICE_ID_PRO` are optional at the env-schema level (`src/env.ts`)
  — unset, every billing route returns a clear 503 instead of the server
  refusing to start, so a from-scratch clone can run every other feature
  and the full non-billing test suite without a Stripe account at all. The
  entire `stripe` package is mocked in
  `backend/test/integration/billing.test.ts` — no real network calls, no
  account needed to run the suite.
- **`checkout.session.completed` doesn't grant Pro by itself — it retrieves
  the subscription and checks its REAL status.** Caught in review, not
  guessed at: a subscription-mode Checkout Session can fire `completed`
  while the subscription itself is still `incomplete` (3D Secure, an async
  payment method) — Stripe's own docs call this out. The original handler
  hardcoded `plan: "PRO", subscriptionStatus: "ACTIVE"` on that event
  alone, which would grant paid access before payment actually confirmed.
  Fixed by extracting `syncSubscriptionStatus()`, shared by both
  `checkout.session.completed` (after an explicit `subscriptions.retrieve`)
  and `customer.subscription.updated` — whichever event actually carries
  `status: "active"` is the one that grants Pro. This also closed a second
  gap the first version had: `customer.subscription.updated` previously
  only ever synced `subscriptionStatus`, so if checkout completed while
  `incomplete` and the subscription later became `active`, nothing would
  ever upgrade the org — `syncSubscriptionStatus` now does that too.
- **`POST /billing/checkout-session` refuses a second checkout while an
  earlier one is still open.** The only pre-existing guard
  (`plan === "PRO" && subscriptionStatus === "ACTIVE"`) only catches a
  previously-COMPLETED upgrade — nothing stopped two tabs on `/billing`,
  or a retry after a slow redirect, from starting two separate Checkout
  Sessions on one Stripe customer while the org was still Free. If both
  were completed, Stripe would end up charging for two active
  subscriptions. Fixed with `stripe.checkout.sessions.list({ customer,
  status: "open" })` before creating a new session — a real network check
  against Stripe's own view of in-flight checkouts, not a local lock,
  since the thing being guarded against spans the user's browser behavior
  across requests Stripe itself mediates, not a single request's
  check-then-act.
- **Downgrade resyncs to Free even when Stripe's cancel call itself
  fails.** `stripe.subscriptions.cancel()` throws if the subscription is
  already gone on Stripe's side (dashboard cancellation, or the webhook
  just hasn't arrived yet) — not `BillingNotConfiguredError`, so it used
  to fall through to a raw 500 instead of the same clean resync the
  adjacent "no `stripeSubscriptionId` on record" case already got. Both
  paths now converge on one resync-and-respond block regardless of how
  they got there, logged as a `warn` (Stripe already agreeing with us
  isn't an error) rather than swallowed silently.
- **Downgrade's response now carries the full `BillingPlan` shape**
  (`seatsUsed`/`aiDraftsUsedThisMonth` included) instead of a 4-field
  subset — the frontend type declared 6 fields for this call all along;
  it only worked because the one call site merges onto the previous
  state (`{ ...prev, ...updated }`) rather than replacing it outright.
- **Not built: the Billing Portal, proration, multiple seats per price,
  invoices/receipts UI, and a trial period.** Stripe's hosted Billing
  Portal would be the more complete long-term answer for self-service plan
  management (payment method updates, invoice history) but needs its own
  dashboard configuration step a reviewer running this fresh wouldn't have
  — a plain Checkout Session + our own downgrade button needed nothing
  external to configure beyond one Price id.

## 11. Platform admin is the platform's highest authority over membership

Clarified after the fact, not guessed at from the brief alone: "owner" means
owner of one organization, scoped to that org like every other tenant
role; "admin" (the platform admin, a completely separate system per
decision #1) sits above every organization, not inside one, and can grant
or revoke OWNER and create a user directly in any org. Two new routes,
both in `backend/src/admin/routes.ts` (cross-org by design, `rawDb`):

- **`PATCH /admin/organizations/:id/users/:userId/role`** — change any
  user's role to OWNER/ADMIN/AGENT. The one guard: an organization can
  never be left with zero OWNERs (demoting the last one is refused with
  409) — otherwise owner-only actions (billing, inviting an admin) would
  have no one left who could ever perform them again. Promoting a
  replacement first, then demoting, is two requests, not one combined
  "transfer ownership" endpoint — simpler, and the guard doesn't care
  about ordering within a request anyway, only the end state. **Caught in
  review, not in the first draft:** the zero-owner check was originally a
  plain read-then-write (count other owners, then update) with no lock —
  two owners A and B each being demoted in the same instant would each
  independently count "the other one" as still OWNER, both pass, and the
  org ends up with zero. Same TOCTOU shape as the invites seat-limit race
  (decision #9), same fix: the whole read-count-write now runs inside
  `withOrgLock()`, the identical per-org Postgres advisory lock
  `src/invites/service.ts` already exports for exactly this "derived
  count across rows, no single row to lock" problem. A regression test
  fires both demotions concurrently and asserts exactly one wins.
- **`POST /admin/organizations/:id/invites`** (+ a paired `GET` to list
  pending ones) — admin creates a user directly inside ANY org, at ANY
  role including OWNER. This deliberately reuses the exact same
  seat-limit / duplicate-member / duplicate-invite / per-org-lock logic
  the tenant-side `POST /invites` uses (decision #9) — extracted into
  `backend/src/invites/service.ts`'s `createInvite()` so both callers
  share one implementation instead of two copies drifting apart. An
  admin-created user still occupies a real seat; the admin doesn't get a
  seat-limit bypass, only a role-and-target-org bypass (any role, any
  org, instead of "only ADMIN/AGENT, only your own org").
- **`invitedByUserId`/`invitedByAdminId` are both nullable on `Invite`,
  exactly one ever set.** Not an FK to either table (same reason
  `invitedByUserId` never had one — `User` and `PlatformAdmin` are
  deliberately unrelated models, decision #1), so this is an
  application-level invariant (`service.ts`'s `createInvite()` is the
  only writer), not a database constraint. A `CHECK` constraint
  expressing "exactly one of these two is null" was considered and
  skipped — the single write path already makes violating it require a
  bug in that one function, not a missing guard at every call site.
- **The tenant-side privilege-escalation rule (ADMIN cannot invite ADMIN)
  has no equivalent here, by design.** It exists to stop a non-owner
  tenant admin from quietly making themselves or an ally an admin inside
  their own org. The platform admin isn't "inside" any org to begin with
  — there's no symmetric self-escalation risk to guard against, and
  being unable to grant OWNER would make "admin can grant and revoke
  owners" (the actual ask) impossible to build.
- **The admin panel's organization detail page** (`/admin/organizations/:id`,
  `AdminOrgDetailPage.tsx`) is new this round too — previously the admin
  landing page only listed organizations with no way to click into one
  (decision #10's old cut list). It's also where the already-existing but
  previously page-less limits/suspension routes (decision for admin panel,
  features 13-16) finally got a UI.

## 12. What was cut this round

> **Superseded by #18.** This list is from an earlier round. The Settings page, the
> Vercel rewrite, the signup page, AI drafts and the admin pages it lists as cut
> have since been built; #18 is the current, honest list of what is not done.

Scope for this pass: Docker Postgres, JWT auth (signup/login/refresh/logout/
password reset), multitenancy enforcement at the data layer, platform admin
login + a working subset of the admin panel (list orgs, view one org,
change plan limits, suspend/re-enable, view recent errors), lockout +
rate-limiting, structured/redacted logging, the full unit + integration
test suite for all of the above, the customer login page + a minimal
authenticated landing page wired to it, letting the same login page fall
back to admin credentials and a minimal admin landing page listing
organizations, a shared sidebar/navigation shell for every logged-in
page, tickets end to end — create/list/view/update, comments, a
Jira-style board with priority and assignment, all scoped to the
organization exactly like everything else, and (this round) invites
(token-based, seat-enforced, owner/admin-only) and Stripe billing
(self-serve free signup, in-app upgrade/downgrade, webhook-driven plan
state, test mode throughout).

Cut, deliberately, for later rounds (not forgotten — tracked here per the
brief's "what you cut, and why"):

- **AI drafts** (feature 4) — now that invites and billing exist, this is
  next. `AiUsageEvent` (the table billing's usage counter already reads
  from) exists in the schema; the actual "draft a reply" route and the
  local-Claude-Code-backed LLM service don't exist yet.
- **Stripe Billing Portal, proration, invoices/receipts UI, trial
  periods.** See decision #10.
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
- **Drag-and-drop on the ticket board, ticket deletion, labels/tags, and
  board-side pagination.** The board fetches up to 100 tickets per load
  (decision #8) — fine at demo scale, not something a growing org should
  rely on; `GET /tickets` already supports `limit`/`offset` server-side,
  only the UI doesn't use them yet.
- **Invite resend, and transferring ownership.** See decision #9.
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

## 13. AI drafts, Settings, signup page, and the deploy path

Updates to decision #12: the Settings page, the Vercel SPA rewrite, and the
signup page are no longer cut. Also records the earlier removal of the
org-scoped ADMIN role from decision #9 (an owner invites AGENTS only; only
the platform admin grants OWNER, see #11).

**AI drafts (`backend/src/ai/`).**
- Provider: Google Gemini (`gemini-3.1-flash-lite`) over plain REST, free tier. It
  is the only option that costs nothing and needs no card. The provider and
  model are read from the `PlatformSetting` row the admin AI settings page
  edits, so swapping to a paid model is a settings change plus one new class
  implementing `AiProvider`. Ruled out: local Claude Code (works only on the
  developer's machine, the app runs on a droplet); a hosted paid API as the
  default (the brief says free or very cheap).
- Free-tier trade-off: Google may use free-tier prompts for training and
  applies rate limits. Fine for demo tickets, not for real customer data.
  Move to the paid tier before onboarding real customers.
- Quota is enforced by reserving a usage row under the same per-organization
  advisory lock seat checks use, then calling the model outside the lock.
  A failed call deletes its reservation, so an outage never burns quota. A
  reservation left by a crashed process stops counting after 60 seconds
  (`ai/usage.ts`, one predicate shared by the draft route, the billing page
  and the admin usage view).
- Ticket text is untrusted: instructions live in the system prompt, the
  ticket is fenced in `<ticket>` tags (a typed closing tag is neutralized),
  and the output is only ever editable text for a human, never posted.
- The key goes in the header (`x-goog-api-key`), never the URL. Provider
  error bodies are not logged: they can echo the prompt.

**Settings.** Both account kinds can change their password
(`POST /auth/change-password`, `POST /admin/auth/change-password`). The
current password is re-checked, the shared lockout counter applies (rule 7),
a wrong one is 400 not 401 (the frontend treats 401 as session expiry), and
every session is revoked, so the client signs out. Tenant accounts also get
"Contact Deskly" (`SupportMessage`); the admin reads and resolves them on a
Messages page and replies by email. `fromEmail` comes from the account, never
the request body.

**Signup page** at `/signup`, linked from the login page. The backend route
already existed.

**Deploy.** `frontend/vercel.json` has the SPA rewrite and security headers.
Vercel's Git integration deploys the frontend on every push to `main`
(changed from "CI only": it blocked the first deploy and added nothing while the
CI Vercel secrets are unset). CI deploys the backend over SSH
(`scripts/deploy-backend.sh`); its optional frontend job skips until its secrets exist.
Setup: `docs/deploy.md`.

**Still open:** Sentry (or equivalent) 5xx alerting, real email delivery,
httpOnly-cookie tokens.

**Why Google Gemini (the reasons, each one checked, not assumed).**
1. **Free to start, no card.** A Google AI Studio key costs nothing and needs no
   payment method, which matches the brief ("free hosting... please do not spend
   money") and means a reviewer can run the AI path without our billing details.
2. **Cheap by construction when it is not free.** A draft here is tiny: measured
   at 184 prompt tokens and 88 completion tokens for a realistic ticket, and the
   output is capped at 400 tokens. A "lite" model is enough for a short, polite
   reply, so the paid tier would cost a fraction of a cent per draft. Every call
   records its token counts (`AiUsageEvent`), so the real cost is measurable
   rather than guessed.
3. **Fast enough for a button click.** Measured 1.6 to 4.4 seconds per draft.
4. **One plain HTTPS call, no SDK.** Fewer dependencies and a smaller supply-chain
   surface; the whole provider is about 90 lines and tested with a mocked `fetch`.
5. **Not locked in.** The provider sits behind an `AiProvider` interface and the
   platform admin picks provider and model in the admin panel, so moving to a
   paid model, or to another vendor, is a settings change plus one small class.

What it costs us, stated plainly: the free tier may use prompts for training and
is rate limited, and Google retires model names without notice (the first
default stopped working for new keys, below). That is acceptable for demo data
and not for real customer tickets: move to the paid tier first.

**Ruled out for the AI.** Local Claude Code (works only on the developer's
machine, but the app runs on a server); a paid hosted model as the default (the
brief asks for free or very cheap); a self-hosted open model (needs a GPU host,
which is neither free nor small).

**Cost recording.** Done, see #19: every draft stores its token counts and an
estimated cost at list price.

**Model note (2026-11-22).** `gemini-2.5-flash` was already closed to new
Google accounts (HTTP 404 "no longer available to new users"), so the default
is `gemini-3.1-flash-lite`, checked live against a fresh free-tier key.
`gemini-flash-latest` timed out in the same check. Model availability changes
without notice: if drafts start returning 502 after a Google change, check
the Errors page for "AI draft failed" and pick another model in AI settings.

## 14. Silent token refresh

Access tokens last 15 minutes; users were signed out that often. `frontend/src/lib/session.ts`
now renews them in the background. Every authenticated API call goes through
`fetchWithAuth`: on a 401 it refreshes once and retries once. On a page reload with a
stale access token, session restore refreshes before giving up.

- **Single flight.** Refresh tokens rotate (the backend revokes the one presented), so
  concurrent 401s share one refresh call. A second call would present a revoked token
  and sign the user out.
- **Cross-tab.** localStorage is shared. If our refresh is rejected but the stored
  refresh token changed meanwhile, another tab won the race; we adopt its result.
- **Only a rejected refresh ends the session.** Network failures and 5xx keep it, so a
  flaky connection never signs anyone out. A rejection clears tokens, fires
  `deskly:session-expired` (AuthProvider resets, RequireAuth redirects) and leaves a
  one-shot notice the login page shows.
- Both account kinds use their own refresh endpoint (decision #1 is untouched).
- Ruled out: refreshing on a timer (wakes idle tabs, wastes rotations) and moving
  tokens to httpOnly cookies (a backend contract change, still open from decision #4).

**Body-less requests (fix, 2026-11-22).** The shared request helper
(`frontend/src/lib/session.ts`) used to send `Content-Type: application/json`
on every call. Fastify answers a body-less request that claims JSON with
`400 FST_ERR_CTP_EMPTY_JSON_BODY`, so "Draft reply with AI", "Revoke invite"
and checkout all failed from the browser with "Bad Request". Server tests
missed it because `app.inject()` sends no header. The helper now sets the
header only when a body exists. Chosen over a global empty-body parser on the
server because that would loosen parsing for every route, including the
security-sensitive ones. Also: the Gemini provider retries Google's transient
500/502/503/504 up to 3 attempts (0.8s, 1.6s pauses) but never a 429, a
timeout or a network error.


## 15. Security review (feature 7), with what was found and fixed

I checked each part of feature 7 against the code and against the running app,
and wrote the checks as tests so they stay true
(`backend/test/integration/security.test.ts`, `backend/test/unit/redaction.test.ts`,
and section 8 of `scripts/verify-e2e.sh`).

- **Input validation.** Every body and query already went through zod. URL ids and
  the login body were only type-cast (not injectable, since queries are
  parameterized, but not validated). **Fixed:** `lib/params.ts`, every `:id` is a
  uuid (a bad one is a 404), login validates its whole body, the admin
  `/users` and `/errors` queries are validated. Mass assignment is covered by a test.
- **Secrets out of the code and the logs.** `.env` is gitignored; secrets are
  read through a validated `env.ts`; passwords and tokens are stored hashed.
  Two real leaks **found and fixed**: (1) `redactSensitive()` lowercased each key
  but compared it to camelCase names, so `passwordHash`, `accessToken` and
  `refreshToken` were never redacted in the audit log. It is now a
  case-insensitive substring match; (2) the HTTP request log would have recorded
  the invite token because it rides in the URL path (`/invites/by-token/<token>`);
  request URLs are now masked before logging. Provider errors are logged by
  status only, and prompts and ticket text are never logged.
- **Headers and CORS.** Helmet defaults plus a deny-everything CSP (the API
  serves only JSON), no `X-Powered-By`; CORS allows only the configured
  origin(s); a global and a stricter per-route rate limit. The static frontend
  on Vercel now sends `nosniff`, `X-Frame-Options: DENY` and a referrer policy
  (`frontend/vercel.json`). **Gap:** no Content-Security-Policy on the frontend,
  because its `connect-src` must name the API origin, which is not known until
  deployment.
- **Safe errors.** One central handler: 5xx are generic, detail goes to the
  audit log. Unknown email and wrong password are indistinguishable by message
  and timing (decoy hash).
- **Least privilege.** Owner versus agent enforced on the server. Tenant and
  platform-admin auth are separate systems (own table, secret and `typ`). **Fixed:**
  the role used for authorization is now read from the database on every
  request, not from the token, so a demotion, suspension or deletion by the
  platform admin applies on the very next request instead of up to 15 minutes later.
  **Gap:** the app connects to Postgres as the database owner. A least-privilege
  deployment would use a role with only SELECT/INSERT/UPDATE/DELETE and a
  separate migration role; I did not set that up because it is environment
  specific. Stripe: use a restricted key in production.
- **Known trade-offs, not fixed.** Tokens are in `localStorage` (decision #4,
  upgrade path is httpOnly cookies). The login 409 "this email belongs to more
  than one organization" is returned before the password is checked, so it
  confirms an email exists in those organizations (it exists because a second
  signup must stay separate, definition of done 10; a stricter version would
  verify the password against every candidate first).

## 16. Admin user controls, and a seat is an active user

**Suspend and delete users.** The platform admin can suspend, resume and delete
any user, the way it can suspend an organization. Suspension is enforced where
organization suspension is: at login (only after the password is correct, so it
never confirms an account exists), at refresh, and on every API call
(`authenticate`). It also revokes the user's refresh tokens. Delete is a real
delete, and it keeps the organization's history: `Ticket.createdBy` and
`Comment.author` became nullable with `ON DELETE SET NULL`, and the UI shows
"Deleted user". Ruled out: soft-delete (a tombstone row) because every query,
seat count and list would then need a `deletedAt` filter, which is easy to
forget; and blocking deletion of anyone who wrote a ticket, which would make
deletion useless. The only guard is the existing one: an organization's only
owner cannot be deleted, enforced under `withOrgLock` like role changes.
The admin can also cancel a pending invite.

**Seats.** The old rule counted pending invites, so an organization with 2 users
and 1 pending invite on a 3-seat plan looked full and an admin could not add a
user. A seat is now an **active user**. The limit is still never exceeded
because it is enforced where a seat is actually taken: invite creation refuses
when active users are already at the limit, and acceptance re-checks under the
per-organization lock, so several pending invites racing for the last seat
produce exactly one acceptance (tested). Trade-off, accepted: an owner can send
more invites than there are seats, and the surplus ones fail when accepted.

**Draft confirmation.** "Draft reply with AI" now asks first, because each
draft spends one of the organization's monthly drafts and sends the ticket's
text to the AI provider. The dialog shows the usage so far.

## 17. What I would do with more funding and resources

*If I had more funding and resources, I would create a separate Docker
container with its own database for each organization, for safer separation of
data.*

Today every organization shares one Postgres database, and isolation is
enforced in code: `forOrg(organizationId)` injects the organization filter into
every query, `findOwnedOrNull` re-checks ownership of any id from a request,
and the tests and the e2e script try to break it. That is strong, but it is a
software guarantee, and one missed filter in one new query would break it. A
database per organization makes the guarantee structural: a bug cannot read
another organization's rows because they are not in the same database. It also
gives per-customer backup and restore, per-customer data residency, and a clean
"delete this customer" (drop the database).

Why I did not do it here: it multiplies the operational work (provisioning a
container on signup, a connection pool per tenant, running every migration N
times and handling partial failure, backups per database, monitoring), and the
brief asks for free hosting. A single shared Postgres on a free tier is what
fits, so the isolation is enforced and tested at the application layer instead.

Cheaper stepping stones I would take before that: Postgres **row-level security**
with the organization id set per connection (the database then refuses a
cross-tenant read even if application code forgets the filter), a **least-privilege
database role** for the app, and **schema per tenant** for larger customers.

Other things I would do with more time or money: real email delivery
(invites are shown on screen today, and password reset is the no-email demo flow
in #23, which EmailJS would replace), httpOnly-cookie sessions,
the paid AI tier plus recorded per-draft cost, a Content-Security-Policy on the
frontend, a staging environment with Stripe in test mode and the production one
in live mode, and load testing.

## 18. What is not done

Honest list, against `brief/features.md` and `brief/definition-of-done.md`:

- **Sentry is connected; one part is not independently verified.** The code, the
  scrubbing, the throttle and the admin "Send test alert" button are tested with
  the SDK mocked (#19), and the owner confirmed on 2026-11-23 that the test alert
  works against a real Sentry project on the live site. The alert RULE (who is
  emailed, and when) lives in Sentry's own settings, not in this repo, and I have
  not seen it.
- **It is deployed, but the CI deploy is not switched on.** The frontend is live on
  Vercel and the API on a droplet (#21), checked by `npm run verify:live`. CI
  deploys the backend only once four GitHub secrets exist (`docs/deploy.md`);
  until then a deploy is `git pull` plus `bash scripts/deploy-backend.sh` by hand.
  GitHub Actions was failing on a broken workflow file and a missing Prisma step,
  both fixed and guarded (#22); a green run on GitHub itself is not yet confirmed.
  The brief asks for free hosting and a DigitalOcean droplet is paid, which is a
  compromise to tell the reviewer about.
- **A real Stripe upgrade has not been run end to end by automation.** Checkout
  session creation and webhook signature rejection are checked against real
  Stripe in the e2e script; the paid-then-upgraded path is mocked in tests and
  left to the manual browser walk.
- **Real email.** None. Invite links are shown on screen, as the brief allows.
- **Password reset is the no-email demo flow, which is not safe for a real product.**
  Anyone who knows an email address can reset that account, and the page says
  whether an email has an account. Cut for lack of an email service; the strict
  version is built and tested behind `EMAIL_DELIVERY=none`, and EmailJS is what I
  would use to send a real link (#23).
- **No separate admin role.** The feature list names owner, admin and agent. Only
  owner and agent exist; the platform admin is a separate system. The removal is
  recorded in #9 and #11, but the reason was not written down at the time, so
  read it as a cut against the feature list, not as a design choice.
- **A platform admin cannot delete a whole organization.** It can suspend and
  re-enable one (what the brief asks for), delete individual users and cancel
  invites. Deleting an organization would also need a rule for an active Stripe
  subscription, so I left it out. Test organizations can be removed by SQL.
- **No automatic database backups.** The database is a Docker volume on one
  droplet; the manual dump is in `docs/deploy.md`. One machine is one failure.
- **AI draft limits.** The free Gemini tier may train on prompts, and staff emails
  are in the prompt (#13, #24), so this is for demo data only. The cost figure is
  an estimate at list price and counts visible output tokens, so a model that
  spends hidden reasoning tokens would read low (#19). Only four model names are
  offered and only Gemini is implemented (#25).
- **No bonus features.** No text-to-speech or speech-to-text.
- **`GET /admin/me`.** After a reload the admin's email is blank on Settings.
- **Frontend CSP, httpOnly cookies, least-privilege database role** (see #15).
- **Browser-level verification.** The UI is covered by component tests and
  checked by eye, not by an automated browser run.

## 19. Error alerting with Sentry, and recorded draft cost

**Sentry (feature 11, definition of done 21).** A 5xx is reported to Sentry from
the one place that already decides what a 5xx is: the central error handler in
`app.ts`, through `captureServerError`. A crash of the whole process is reported
too (and flushed before exit). Browser render crashes are reported from an error
boundary, which also replaces the blank white page a crash used to cause (that
happened once: the ticket page threw on a missing array).

- **Why Sentry, and what was ruled out.** It has a free plan, is one dependency,
  and does the part that is hard to build well: grouping a thousand identical
  errors into ONE issue and alerting once, which is the brief's "an alert when
  the server errors, without flooding anyone". Ruled out: a home-made alert (an
  email or Slack webhook from the error handler) because deduplication, rate
  limits and a place to read the history would all have to be written and
  hosted by us; log-based alerting (Loki and Grafana) because it needs more
  infrastructure than the free hosting allows.
- **Not flooding.** Two layers. We throttle before sending (one event per
  distinct error per minute, at most 20 a minute for the process), which also
  protects the free event quota. Sentry then groups what gets through and its
  default alert fires once per new issue, not once per event.
- **What is sent, and what is not.** Sentry v11 collects headers, cookies, request
  bodies, query strings, user info, database query data and local variables from
  stack frames BY DEFAULT. Each is switched off explicitly, and every event then
  passes `scrubEvent` as a second layer. Events carry the route pattern
  (`/tickets/:id`, never the raw URL), the method, the organization id and the
  user id. Never an email, a body, a header, a ticket's text or a prompt. Error
  messages are scrubbed too, because a database error can print the whole failed
  query (including a password hash).
- **Browser URLs are credentials here.** `/reset-password?token=` and
  `/accept-invite?token=` carry secrets, and Sentry records the page URL on every
  event and in navigation breadcrumbs, so the browser SDK strips every query
  string and fragment, and drops console and input breadcrumbs.
- **Tracing is off**, so the OpenTelemetry auto-instrumentation (which needs a
  preloaded `--import` file under ESM) is not needed. Errors are captured
  explicitly, which keeps the behavior deterministic and testable.
- **Optional by design.** No `SENTRY_DSN`, nothing is sent and the app runs the
  same. The admin Errors page has a "Send test alert" button that says whether
  Sentry is configured and whether it accepted the event.
- **Not verified by me:** delivery to a real Sentry project and the alert email.

**Draft cost (feature 4: "record usage and cost").** Each successful draft stores
its prompt and completion tokens and an **estimated cost**. Stored in
micro-USD (millionths of a dollar), because a draft costs a fraction of a cent
and whole cents would round every one to zero. The price per 1M tokens lives on
`PlatformSetting` and is editable on the admin AI settings page, defaulting to
Google's published rates for the default model ($0.25 in, $1.50 out per 1M
tokens): a measured draft (184 in, 88 out) is about $0.00018. It is an
ESTIMATE at list price: the free tier bills nothing, but the figure is what the
same usage would cost on the paid tier. The admin sees it per organization (list
and detail) and as a platform total for the month. A failed draft records no
cost (its reservation is deleted). Ruled out: storing nothing until the paid tier
is on (the brief asks for cost now), and hard-coding the rates (they change).

## 20. How AI coding agents were used to build this

The brief says to use agents and to show how, so this is the honest account.

- **The workflow is one human directing one coding agent.** Sam describes a
  feature or a bug in plain language in Claude Code; the agent reads the code,
  makes the change, runs the checks, and reports. The product decisions were
  Sam's (the role model, self-serve signup with in-app Stripe upgrade, free
  hosting, what to build next); where there were real alternatives the agent
  stated the trade-offs and Sam chose (decisions #10, #11).
- **Each task is its own git branch in its own worktree**, so two agent sessions
  never overwrite each other's files, and finished branches are merged to `main`.
- **The repo teaches the agent its own rules.** `CLAUDE.md` points at
  `AGENTS.md`, which holds the non-negotiable rules (tenant scoping, validation,
  secrets, errors, seats, frontend request handling) and the commands. Three
  skills encode repeatable procedures: `verify-e2e` (check the running app and
  report what was and was not checked), `new-tenant-route` (the checklist for a
  safe route) and `schema-change` (write a migration and prove it matches the
  schema). Each rule exists because an earlier version of the code got that
  point wrong; for example rule 8 (check the user in the database every request)
  and the redaction fix in #15 were found by checking, not assumed.
- **The checks are the gate, not the agent's confidence.** Tests, lint,
  typecheck, the end-to-end script against the running API, and CI. Several real
  bugs were found by running the real thing rather than reading code (the
  "Bad Request" on AI drafts, the blank ticket page, the redaction bug).
- **Review by a second agent happened early and was then dropped.** On the first
  features a separate reviewing agent read the diff cold and found concurrency
  bugs (the seat-limit and zero-owner races, recorded in #9 and #11). Later, to
  move faster, Sam asked to skip that and rely on the tests, which is a
  trade-off: fewer cold reviews, more weight on the automated checks.
- **What the agent does not do on its own:** push to `main` without the standing
  instruction, deploy, create third-party accounts or keys, or run anything that
  needs `sudo`. Keys are put in `.env` files by Sam.
- **The AI inside the product is not an agent.** The AI draft feature is a single,
  bounded model call per click, behind quota, with ticket text treated as
  untrusted. It cannot take actions.

## 21. How the backend is hosted

A single Ubuntu droplet: nginx terminates HTTPS, pm2 runs the Node process, and
Postgres runs in a Docker container on the same machine. The hostname is a free
`<ip>.sslip.io` name with a Let's Encrypt certificate, so there is no domain to
buy and no DNS to configure. Deploys are a CI job that SSHes in and runs one
script (`scripts/deploy-backend.sh`); the first-time setup is one script
(`scripts/bootstrap-droplet.sh`). Details and the verification status are in
`docs/deploy.md`.

- **Secrets stay on the droplet.** The deploy never writes `.env`, so CI holds
  only an SSH key. Ruled out: CI writing every secret (Stripe, Gemini, JWT,
  Sentry) to the server on each run, which widens what a leaked CI token exposes.
- **Loopback only.** The API binds `127.0.0.1` and Postgres is published on
  `127.0.0.1:5442`, so nginx is the only thing facing the internet. Postgres is on
  an unusual port so it cannot collide with another database on a shared droplet.
- **A bug the proxy would have caused, found before deploying.** Behind nginx
  every request reaches Node from 127.0.0.1, so the IP-keyed rate limiter would
  have put all visitors in one bucket. The backend now trusts exactly one proxy
  hop (`TRUST_PROXY=1`) and nginx overwrites `X-Forwarded-For`, so the header
  cannot be forged. It is a hop count rather than `true` for that reason.
- **Honest cost note.** A droplet is not free hosting, so this choice does not
  meet the brief's free-hosting preference. Ruled out for now: a free-tier PaaS
  (Render, Fly.io), which sleeps or limits the database and would need a hosted
  Postgres.

## 22. Why GitHub Actions was failing, and the guard

Two independent causes, both found by replaying CI in a clean Linux container
(Node 22, a fresh Postgres, `npm ci`, the exact workflow steps) instead of
guessing from a green local run:

- **`ci.yml` was invalid YAML.** Two `run: echo "...: ..."` values contained a
  colon and a space in an unquoted scalar, so GitHub refused the whole file and
  no check ran. It had been invalid since the deploy jobs were added. Fixed with
  block scalars.
- **The backend job never generated the Prisma client** (generated code, not
  committed), so typecheck, one unit test and all 12 integration test files
  failed with "@prisma/client did not initialize yet". It passed on a developer
  machine because the client had been generated there.

`backend/test/unit/workflows.test.ts` parses the workflow and asserts the
structure, the generate-before-use order and the deploy gating. Run against the
old file it fails with the YAML error. Ruled out: `actionlint` (another
dependency and a Docker pull in CI for four assertions).

CI deploys the backend through `scripts/deploy-backend.sh`, which now resolves
its own directory (the droplet's clone is not `/opt/deskly`), wraps its body in a
function (the script `git merge`s a new copy of itself while running, and bash
reads scripts incrementally), reads `PORT` from `backend/.env` without sourcing it
(sourcing leaks stale values into pm2, decision #21), and requires pm2 to report
the app online in addition to a 200 from `/health`.

## 23. Password reset without email (demo mode), and what replaces it

There is no email service, so a reset link cannot be delivered. Resetting works
like this instead (`/forgot-password`): enter the account email; if an account
has it, the page goes straight to "choose a new password" (if the email is in
several organizations it asks which one first); if not, it says "No account
found with that email."

**What is traded away, plainly.** Anyone who knows an email address can set a
new password for that account. There is no proof of mailbox ownership, which is
the entire point of emailing a link. The endpoint also reveals whether an email
has an account. This is acceptable only because this is a take-home demo with no
email provider and the brief allows showing links on screen; it must not ship as
a real product. Before this change the same exposure already existed in a
clumsier form (the reset link came back in the API response to whoever typed the
email), and the old "answers the same for a known and unknown email" test only
checked the status code and message, not that the response carried a link.

**What still protects it.**
- The token is single use, expires, is stored only as a SHA-256 hash, and is
  never written to a log or the audit log (tested).
- Resetting revokes every existing session for that account (tested).
- The request route is rate limited per IP (5 a minute) and the account lockout
  does not apply to it, so this is not an unlimited guessing tool, but a patient
  attacker can still enumerate emails.
- Tenant users only. Platform admins have a separate auth system and no reset
  route at all (decisions #1).
- The strict behavior is built and tested, not deleted: with
  `EMAIL_DELIVERY=none` the route answers identically for known and unknown
  emails and returns no token (`auth.test.ts`, `security.test.ts`). Demo mode is
  the default (`console`) only because nothing can deliver a token yet.

**What I would do with more time: send the link by email with EmailJS.** The
backend would mint the token, hand the link to EmailJS to deliver to the
mailbox, answer generically ("if that email has an account, we sent a link"),
and run with `EMAIL_DELIVERY=none` semantics. The `/reset-password?token=` page
that consumes the link already exists and is tested. **Not built, not tested:**
I have not verified EmailJS's server-side sending limits or its terms; check
those before relying on it.

Ruled out: keeping the on-screen link (same exposure, more clicks, and the token
sat in the response body and the server log); a security-question or
shared-secret scheme (more state to store, weaker than a mailbox).


## 24. What the AI draft is given

The draft prompt (`backend/src/ai/prompt.ts`) contains: subject, status,
priority, description, when the ticket was created and by whom, when it was last
updated, who it is assigned to (or "unassigned"), the current time, and the
newest 20 comments, each with its author and timestamp. Every field is truncated
at 4,000 characters and fenced as untrusted data (decision 13).

- **People are labelled by role** (`owner` or `agent`), and a deleted account is
  written as "a former team member (account deleted)" because its tickets and
  comments are kept. Every person named is staff: customers have no login, so
  the customer's own words are in the description or quoted in a comment. The
  system prompt says so, so the model does not mistake an agent for the customer.
- **Dates are ISO timestamps next to the current time**, so the model can tell a
  ticket opened ten minutes ago from one that waited a week and apologise for a
  delay only when there was one. The clock is a parameter, so the prompt is
  deterministic and tested.
- **Staff emails are sent to Gemini.** Creator, assignee and comment authors are
  included on purpose (the owner asked for the fuller context). The cost: the
  free Gemini tier may use prompts for training (decision 13), so these addresses
  reach a third party. The system prompt tells the model not to print them in the
  reply, and a human reviews every draft before it is posted, but that rule is
  an instruction, not a guarantee. Moving to the paid tier before real customers
  fixes the training concern. Ruled out for now: sending only role labels, which
  would hide this but also make two agents indistinguishable.
- **Limits that remain:** comments older than the newest 20 are dropped, and a
  single field longer than 4,000 characters is cut.

## 25. Choosing the AI model: a list of names, nothing more

The admin AI settings page offers the provider and the model as dropdowns
(`backend/src/ai/models.ts`) instead of free text. The model is only a NAME: the
call is made the same way for every model, and prices stay hand-set next to the
dropdown (changing the model does not change them, and the page says so).
Organizations can see which model is in use: it is on their Billing page and in
the confirmation before an AI draft, both read from the same platform setting,
and the next draft is sent to that model (tested).

- **Why a list.** Free text let the admin save a name nothing serves, which fails
  every draft for every organization until someone fixes it. That already
  happened once with a retired model (decision 13). The server also rejects any
  provider or model not in the list, so calling the API directly cannot bypass it.
- **How the four names were chosen.** Each was sent a one-token request on
  2026-11-23 and answered quickly: `gemini-3.1-flash-lite` (the default),
  `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite-preview`, `gemini-flash-lite-latest`.
  Left out on purpose: the `gemini-2.5-*` models (HTTP 404, closed to new
  accounts), `gemini-3.7-flash` and `gemini-3.8-flash` (HTTP 503 under load),
  `gemini-3.5-flash` and `gemini-3.6-flash` (answered, but in 14 to 17 seconds,
  close to the 20 second request timeout), `gemini-3.1-pro-preview` (no free quota).
  Availability on Google's side changes: re-check before relying on a name.
- **One provider.** Gemini is the only provider that is implemented, so the
  provider dropdown has one entry. A second provider needs a new class behind the
  `AiProvider` interface, not just a name in a list.
- **Ruled out:** filling the dropdown live from Google's model list (an extra call
  on every page load, and a listed model is not always usable: `gemini-2.5-flash`
  was listed and still returned 404); per-model prices and per-model behaviour
  (no behaviour differs by model, and I cannot verify the prices).
- **An older saved model** that is no longer in the list stays selectable and is
  labelled "(not in the list)", and the admin can still edit other settings
  without being forced to change it.
