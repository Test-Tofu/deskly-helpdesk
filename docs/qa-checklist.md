# End-to-end QA checklist

Manual, repeatable pass against the **running app** (not the test suite —
that's `npm run test:backend`). Run this after `npm run dev:db`,
`prisma:migrate`, `prisma:seed`, and `npm run dev:backend` are all up.
`scripts/verify-e2e.sh` automates the API-level checks below (`curl` +
`node`, no `jq` dependency); items marked **[manual]** need a
browser/Prisma Studio because they're about something the automated
script can't assert on its own.

Maps directly to `brief/definition-of-done.md`. Check each box; if a step
fails, log it in `docs/decisions.md` or the final write-up under "what you
checked and what you did not," rather than silently skipping it.

## As a customer

- [ ] 1. `POST /auth/signup` with a new email creates a new organization
      and returns an access + refresh token. **[automated]**
- [ ] 2. Log out (`/auth/logout` with the refresh token), then log back in
      with `/auth/login`. **[automated]**
- [ ] 2a. **[manual]** In the browser at `/login`: sign in with a seeded
      demo login (`owner@acme-demo.test` / `DemoOwnerPass!2024`), land on
      the dashboard, click "Log out," confirm you're bounced back to
      `/login`. Then try a wrong password (see the generic error), and
      sign up the SAME seeded org's owner a second time elsewhere (or any
      email already seeded under two orgs) to see the organization-picker
      screen instead of an error.
- [ ] 2b-ui. **[manual]** Reload the page while logged in — confirm you
      stay logged in (session restore via `GET /me` on mount,
      `frontend/src/context/AuthContext.tsx`) rather than bouncing to
      `/login`.
- [ ] 2b. Request a password reset, grab the link from
      `devResetLinks` in the response (no real email provider yet — see
      `docs/decisions.md`), confirm it, log in with the new password, and
      confirm the OLD password now fails. **[automated]**
- [ ] 3. Invite flow: an owner or admin invites a teammate; an agent is
      refused; the organization's seat limit blocks a new invite once
      full. **[automated]**: `backend/test/integration/invites.test.ts`
      covers owner/admin can invite, agent refused (403), ADMIN cannot
      grant ADMIN (403), seat-limit enforcement at both send and accept
      time, duplicate-invite/duplicate-member rejection, expired-invite
      rejection, and cross-organization isolation on the invite id.
      **[manual]**: on `/team`, click "Invite teammate," send one, copy
      the shown dev invite link (no email provider — see
      `docs/decisions.md` §9), open it in an incognito window, set a
      password, confirm you land on the dashboard logged in as the new
      teammate, and the new teammate now appears in `/team` for the
      original organization.
- [ ] 4. Create a ticket, add comments, and change its status.
      **[automated]** (`backend/test/integration/tickets.test.ts`,
      `frontend/src/pages/TicketDetailPage.test.tsx`). **[manual]** On
      `/tickets`: click "New ticket," fill in a subject (priority and
      assignee optional), submit, confirm the card appears in the
      "Open" column. Click into it, change status/priority/assignee via
      the dropdowns, add a comment, confirm it appears immediately under
      the description without a page reload.
- [ ] 4-isolation. **An organization can never see another
      organization's tickets** — the specific requirement this feature
      was built around, not a generic multitenancy afterthought.
      **[automated]**: `scripts/verify-e2e.sh` and
      `backend/test/integration/tickets.test.ts` ("GET /tickets —
      isolation and filtering") both create a ticket in org A, log in as
      org B, and confirm `GET /tickets` never lists it and
      `GET /tickets/:id` / `POST /tickets/:id/comments` against org A's
      ticket id both return `404` with zero comment rows created — not a
      403 or empty list that could mean "exists but hidden." **[manual]**:
      sign in as two different seeded demo orgs in two browser profiles
      (or one normal + one incognito window) side by side; confirm
      neither's board or ticket URLs work for the other.
- [ ] 5. Billing with Stripe: a free organization sees its plan/limits/usage,
      upgrades to Pro through a real Stripe Checkout session (test mode),
      and can downgrade back to Free. **[automated]**:
      `backend/test/integration/billing.test.ts` covers `GET /billing/plan`
      defaults, `POST /billing/checkout-session` (customer creation/reuse,
      agent refused, already-Pro refused), the webhook handling
      `checkout.session.completed`/`customer.subscription.updated`/`.deleted`
      with a mocked Stripe SDK (no real network calls), cross-organization
      isolation by Stripe subscription id, and `POST /billing/downgrade`
      (agent refused, already-Free refused). **[manual]**: on `/billing` as
      a seeded demo owner, click "Upgrade to Pro," complete Stripe's test
      checkout with card `4242 4242 4242 4242`, land back on `/billing`,
      and (once `stripe listen --forward-to localhost:4000/billing/webhook`
      delivers the webhook) confirm the plan badge flips to Pro with
      25 seats / 1,000 drafts. Click "Downgrade to Free" and confirm it
      flips back immediately (no webhook wait needed for this direction
      — see `docs/decisions.md` §10).
- [ ] 6–9. AI drafts: **not yet built this round** — see
      `docs/decisions.md` §11 "what was cut."
- [ ] 10. Sign up twice with the SAME email, two different organization
      names. Confirm the two organizations get different ids, and that
      logging in afterward without a slug returns `409` with both
      organizations listed as choices. **[automated]**
- [ ] 11. Role enforcement (owner/admin-only actions refused for an
      agent): **unit-tested** (`backend/test/unit/requireRole.test.ts`)
      AND exercised end to end now that invites and billing exist —
      `POST /invites` (403 for an agent, and 403 for an admin trying to
      invite another admin), `POST /billing/checkout-session`, and
      `POST /billing/downgrade` (403 for an agent) in
      `backend/test/integration/invites.test.ts` and `billing.test.ts`.

## As the platform admin

- [ ] 12. Log in at `/admin/auth/login` with the seeded admin
      (`admin@deskly.dev` / see `prisma/seed.ts` output). Confirm a
      *customer's* email+password gets `401` on this route, and the
      admin's credentials get `401` on `/auth/login`. **[automated]**
- [ ] 12-ui. **[manual]** In the browser, type the seeded admin's email
      and password into the SAME `/login` form a customer uses. Confirm
      you land on `/admin` (not `/`) and see the organizations table.
      Then confirm a customer's credentials on that same form still land
      on `/`, never `/admin` — the fallback only ever upgrades a *failed*
      tenant attempt, it never runs for one that already succeeded.
- [ ] 12-sidebar. **[manual]** As a customer on `/`: confirm the sidebar
      shows the logo/title, "Dashboard," then — separated at the bottom —
      "Settings," a divider, and "Log out," in that order. There is no
      "Admin" link anywhere in this sidebar (see `docs/decisions.md` #6
      — removed on purpose, a customer-facing surface must never hint
      that an admin portal exists). As the platform admin on `/admin`:
      confirm the SAME sidebar shows "Organizations" at top and
      "Settings"/"Log out" at the bottom. "Log out" from either page
      returns you to `/login` and clears the session (a page reload
      then shows the login form, not a flash of the dashboard).
- [ ] 13. `GET /admin/organizations` lists every org with plan, seats
      used, AI drafts used this month, and subscription status.
      **[automated]**
- [ ] 14. `GET /admin/organizations/:id` shows that org's users and
      recent audit-log activity. **[automated]**. **[manual]**: on
      `/admin`, click an organization's name and confirm it opens
      `/admin/organizations/:id` (this page didn't exist before this
      round — the landing page only listed organizations).
- [ ] 14a. Platform admin is the platform's highest authority over
      organization membership: it can change any user's role (including
      granting/revoking OWNER) and create a user directly inside any org
      at any role, bypassing the tenant-side "ADMIN cannot invite ADMIN"
      rule. **[automated]**: `backend/test/integration/adminPanel.test.ts`
      ("platform admin manages organization membership") covers
      promote/demote, the zero-owner guard (including under concurrent
      demotions — a real race caught in review and fixed with the same
      per-org lock invites use, see `docs/decisions.md` §11), cross-org
      scoping on both the user id and the org id, admin-created invites
      still respecting the seat limit, and those invites accepting
      through the identical flow a tenant-sent one does. **[manual]**: on
      an org's detail page, click "Create user," make someone an Owner,
      copy the dev invite link, accept it in an incognito window, then
      come back and demote the ORIGINAL owner — confirm it succeeds now
      that two owners exist, then try demoting the last remaining owner
      and confirm it's refused.
- [ ] 15. `PATCH /admin/organizations/:id/limits` changes `aiDraftLimit`
      or `seatLimit` and the new value is immediately visible on a
      re-fetch. **[automated]**. **[manual]**: on an org's detail page,
      change the "Seat limit" / "AI drafts / month" fields and click
      "Save limits" — confirm the values persist on reload.
- [ ] 16. `PATCH /admin/organizations/:id/suspension` with
      `{"suspended": true}`, then confirm a user from that org gets `403`
      on `/auth/login` AND on `/me` with an access token issued *before*
      the suspension (proves it's checked per-request, not just at
      login). Re-enable and confirm access returns. **[automated]**.
      **[manual]**: on an org's detail page, click "Suspend
      organization" and confirm the badge flips to "Suspended"; click
      "Resume organization" and confirm it flips back.
- [ ] 17. AI settings (provider/model/on-off) from the panel: **not yet
      built** — depends on the AI drafts feature landing first.
- [ ] 18. `GET /admin/errors` shows recent error-level entries. Trigger
      one by hitting a route that 500s (or insert an `AuditLog` row
      directly, as the integration test does) and confirm it appears.
      **[automated]**

## As an engineer reading the work

- [ ] 19. `AGENTS.md` "Running this locally" section, run verbatim on a
      clean checkout, gets the app running and the tests passing.
- [ ] 20. Push a branch, confirm `.github/workflows/ci.yml` runs and goes
      green; confirm the `deploy` job only triggers on `main` and only
      after `backend` passes.
- [ ] 21. Force a 500 (e.g. temporarily throw inside a route) and confirm:
      the client gets a generic message, no stack trace; `recordEvent`
      writes exactly one `AuditLog` row and one log line, not a flood.
- [ ] 22–25. See `docs/decisions.md` for the explained decisions, cuts,
      and reasoning; see the required architecture diagram (TODO once
      enough features exist to make it worth drawing — a diagram of
      three endpoints is not informative).

## Security spot-checks (feature 7)

- [ ] Every mutating route rejects a malformed body with `400`, not `500`
      (covered by the "rejects a weak password" / "rejects a malformed
      email" tests, generalized by Zod validation on every route).
- [ ] `helmet` + locked-down CORS are active: `curl -i` the API from a
      disallowed `Origin` and confirm no `Access-Control-Allow-Origin`
      echoes it back.
- [ ] No response body ever contains a password hash, a JWT secret, or a
      raw refresh token in an error message (grep the test output for
      the string "Secret" / "passwordHash" to be sure nothing leaked).
- [ ] 5 wrong-password attempts lock the account for 15 minutes, on both
      `/auth/login` and `/admin/auth/login`.
