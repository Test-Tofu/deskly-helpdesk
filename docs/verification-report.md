# Verification report

The recorded result of checking the running app, written to answer the brief's
"show us what you checked and what you did not" (feature 9, definition of done
22). How to repeat it: `docs/qa-checklist.md`. Each definition-of-done item
mapped to its evidence is in that file; this one is the receipt.

- **Date:** 2026-11-22
- **Code under test:** branch `samchenexe/sentry-and-draft-costs-d33980ad` (merged to `main`)
- **Environment:** a fresh backend started from that branch on a scratch port
  (`NODE_ENV=development`, so the production rate limits were active), against
  a freshly reset and seeded **test** Postgres, with real Stripe test-mode keys
  and a real Gemini key configured, and **no Sentry DSN**. Not the live site:
  none exists yet.

## Result

| Layer | Command | Result |
|---|---|---|
| Backend unit tests | `npm run test:unit --workspace backend` | **135 passed** (12 files) |
| Backend integration tests (real Postgres, app in-process) | `npm run test:integration --workspace backend` | **174 passed** (11 files) |
| Frontend tests (Testing Library, jsdom) | `npm run test --workspace frontend` | **239 passed** (30 files) |
| Typecheck, lint, build | backend `typecheck` and `lint`; frontend `typecheck`, `lint`, `build` | all clean |
| Migrations | all migrations applied to an empty database, then `prisma migrate diff` against `schema.prisma` | **empty diff**: the migration chain reproduces the schema exactly |
| **End-to-end against the running API** | `npm run verify:e2e` | **144 passed, 0 failed, 1 skipped** |

Things the end-to-end run exercised for real, not mocked: a real Gemini draft
(HTTP 200, usage 1 of 50, shown on the plan page, with its estimated cost
recorded); a real Stripe Checkout Session (a `checkout.stripe.com` URL); Stripe
webhook signature rejection; the production rate limits (the script paces
itself under the 10-per-minute login limit); and the account lockout after 5
wrong passwords. The one skip is real Sentry delivery, because this server had
no `SENTRY_DSN`.

Bugs this verification found and fixed (they are why it was worth doing):
- `redactSensitive()` never redacted `passwordHash`, `accessToken` or `refreshToken` (case mismatch); no test existed. Fixed, tested.
- Invite tokens would have been written to the HTTP request log (they ride in the URL path). Masked, tested.
- URL ids and the login body were cast, not validated. Validated with zod, tested.
- The role used for authorization came from the token, so a demotion took up to 15 minutes to apply. It is now read from the database per request.
- "Draft reply with AI", "Revoke invite" and checkout all failed from the browser (a JSON content-type on a body-less request). Found by calling the real client code against the running server; server-side tests had missed it. Fixed, tested.
- The ticket page went blank after changing status (the PATCH response has no comments). Fixed, with a regression test; a render crash now shows a message instead of a blank page.
- Sentry v11 collects headers, cookies, request bodies, query strings, user info, database query data and **local variables from stack frames** by default. Each is switched off explicitly and tested, and the browser SDK strips the tokens that live in this app's page URLs.
- A Prisma error message can print the whole failed query, including a password hash. Strings sent to the audit log or Sentry are now scrubbed.

## Live deployment check (2026-11-23)

Run against the deployed app: frontend `https://deskly-helpdesk.vercel.app`, API
`https://deskly-helpdesk.157-245-133-105.sslip.io` (nginx + pm2 + Docker Postgres
on a droplet). Repeat with `SITE=... API=... npm run verify:live`
(`scripts/live-smoke.sh`, no credentials needed).

**15 checks, 15 passed** (the same checks, run inline before they were packaged):
the deep link `/tickets/abc` loads the app (SPA rewrite); the built bundle points
at the droplet API and not at localhost; security headers are served; `/health` is
200 over HTTPS and plain HTTP redirects to HTTPS; CORS allows the Vercel origin and
refuses another; a bad token is 401; sign-up creates an organization and signs in;
a ticket is created and readable by its owner; **a second organization gets 404
for that ticket id**; and a real Gemini draft returns 200 on the live server.
The packaged script's read-only half was then run on its own (10 of 10, and it
fails as it should when pointed at a wrong API); its flow half was not run a
second time, to avoid creating more test organizations.

Also confirmed by the owner on the live system: sign-in works from the Vercel
site, and the admin "Send test alert" reaches Sentry.

**Still not checked live:** a real Stripe payment through the dashboard webhook,
the layout in a browser (by eye only), and the CI backend deploy job (never run: its GitHub secrets are not set).

## What was checked, section by section

The 144 checks are listed in the output below. In summary: sign-up and sessions
(incl. a second signup staying separate, refresh rotation, logout), password
reset and change, tickets and tenant isolation (a guessed id from another
organization is a 404 for read, update, comment and draft), invites and the
seat rule (a pending invite does not use a seat; the limit is enforced when a
seat is taken), role refusals (agent vs owner), AI drafts (counted, limited,
costed, isolated, switchable by the admin), billing gating, contact-Deskly,
security headers, CORS, validation and safe errors, and the whole admin panel
(limits take effect, plans, organization and user suspension, deleting a user,
canceling an invite, AI settings and cost, errors, the Sentry test endpoint,
users, messages), then brute-force lockout.

## What was NOT checked

(Also printed at the end of every run of the script.)

- **The Sentry alert email.** The wiring is tested with the SDK mocked (a 500 is
  reported once, a 4xx never is, secrets are scrubbed, repeats are throttled), and
  the owner later confirmed "Send test alert" reaches a real Sentry project (after
  this run). Who is emailed is a rule inside Sentry that I have not seen.
- **A real Stripe upgrade.** Paying through hosted Checkout with a test card,
  then the webhook flipping the plan to Pro, and a Stripe-backed downgrade.
  Needs a browser and `stripe listen`. The paid path is covered only by
  `billing.test.ts` with the Stripe SDK mocked.
- **The CI deploy and a green GitHub run.** (This run predates the deployment; see
  the live check above.) The backend CI deploy has never run, and GitHub
  Actions was failing on a broken workflow file and a missing Prisma step until
  fixed afterwards (decisions 22).
- **Anything in a real browser.** Layout, the pinned sidebar, the auto-growing
  comment box, dialogs and the error-boundary page are covered by jsdom
  component tests, which have no layout engine, and were checked by eye.
- **AI draft quality**, **real email**, **load**, **token expiry in real time**
  (mocked in unit tests; the refresh contract is exercised live by the script),
  and **accessibility** beyond roles and labels.

## Full output of the end-to-end run

```text
== Deskly end-to-end verification against http://127.0.0.1:4010 ==
   2026-11-22T06:08:36Z

-- 1. Sign up, sessions, log out (DoD 1, 2, 10) --
  [ok]   signup creates org A with an owner
  [ok]     ...as OWNER
  [ok]   signup creates org B
  [ok]   org A and org B are different organizations
  [ok]   a SECOND signup with the same email creates a separate organization (DoD 10)
  [ok]     ...with its own id, not org A's
  [ok]   a weak password is refused at signup
  [ok]   GET /me with org A's token returns org A's user
  [ok]     ...in org A
  [ok]   GET /me without a token is refused
  [ok]   a refresh token is exchanged for a new pair (silent refresh contract)
  [ok]   the OLD refresh token is revoked after rotation
  [ok]   the new access token works
  [ok]   logout revokes the session
  [ok]   a logged-out refresh token can no longer be used

-- 2. Password reset and password change (DoD 2) --
  [ok]   reset request accepted
  [ok]     ...and the dev link (no email provider) is returned for on-screen use
  [ok]   an unknown email gets the same 200 (no account enumeration)
  [ok]   reset confirm accepted
  [ok]   a reset token cannot be used twice
  [ok]   the OLD password is rejected
  [ok]   the NEW password works
  [ok]   Settings: change password with a WRONG current password is refused (400, not 401)
  [ok]   Settings: change password with the right current password
  [ok]     ...the changed password logs in

-- 3. Tickets and tenant isolation (DoD 4, 10) --
  [ok]   org A creates a ticket
  [ok]   org A changes its ticket's status and priority
  [ok]     ...status is now PENDING
  [ok]   org A adds a comment
  [ok]   org A reads the ticket back with its comment
  [ok]   org B guessing org A's ticket id is refused (404)
  [ok]   org B cannot change org A's ticket (404)
  [ok]   org B cannot comment on org A's ticket (404)
  [ok]   org B's ticket list never includes org A's ticket
  [ok]   org A's list supports search and a date window

-- 4. Invites, roles and seats (DoD 3, 11) --
  [ok]   org A's owner invites a teammate (a role in the body is ignored)
  [ok]     ...the invite is an AGENT, never OWNER
  [ok]   the invite link resolves without being signed in (the token is the credential)
  [ok]   the teammate accepts and is signed in
  [ok]     ...in org A
  [ok]   an invite cannot be used twice
  [ok]   the teammate (agent) can create a ticket
  [ok]     ...and change its status
  [ok]   an AGENT is refused when inviting (DoD 11)
  [ok]   an AGENT cannot list invites
  [ok]   an AGENT is refused starting billing checkout (DoD 11)
  [ok]   an AGENT is refused downgrading (DoD 11)
  [ok]   org B never sees org A's invites
  [ok]   org A (2 users, free plan = 3 seats) invites a 2nd teammate
  [ok]   a PENDING invite does not use a seat: a 3rd invite is still allowed
  [ok]   the 2nd teammate accepts: org A now has 3 active users (the free limit)
  [ok]   the 3rd invite cannot be accepted: the seat limit is enforced when a seat is taken
  [ok]   with 3 active users, a new invite is refused with the seat-limit message (DoD 7)

-- 5. AI drafts (DoD 5, 6, 7) --
  [ok]   org A asks for an AI draft (200 with a configured key; 503 'not available' without one; 502 on a provider hiccup) (200)
  [ok]     ...the draft has text
  [ok]     ...and reports usage 1 of 50
  [ok]     ...and the owner's plan page shows 1 draft used (DoD 6)
  [ok]   org B asking for a draft on org A's ticket is refused (404): nothing of A reaches a prompt
  [ok]   a draft request without a token is refused

-- 6. Billing (DoD 8, 9, partly) --
  [ok]   the owner sees the plan
  [ok]     ...FREE
  [ok]     ...3 seats
  [ok]     ...50 AI drafts a month
  [ok]     ...3 seats in use
  [ok]   checkout-session answers correctly whether or not Stripe is configured (200 with keys, 503 without) (200)
  [ok]     ...and returns a Stripe-hosted checkout URL
  [ok]   downgrading a plan that is already FREE is refused cleanly
  [ok]   a webhook with a bad signature is rejected (400 with keys, 503 without) (400)

-- 7. Settings: contact Deskly --
  [ok]   an organization sends a message to Deskly
  [ok]   org B never sees org A's messages

-- 8. Security checks (feature 7) --
  [ok]   header X-Content-Type-Options: nosniff
  [ok]   header Content-Security-Policy denies everything by default
  [ok]   header Strict-Transport-Security is set
  [ok]   the framework is not advertised (no X-Powered-By)
  [ok]   CORS allows the configured frontend origin
  [ok]   CORS does NOT allow any other origin
  [ok]   a malformed id in the URL is refused (404), never reaching the database
  [ok]   an empty ticket subject is rejected (400)
  [ok]   an unknown enum value is rejected (400)
  [ok]   login validates its whole body (400 for a non-string organizationSlug)
  [ok]   an unknown route is a plain JSON 404
  [ok]     ...with no stack or internals in the body
  [ok]   login: an unknown email and a wrong password get the identical response
  [ok]   every tenant and admin route tried answers 401 without a token
  [ok]   a tenant token is refused on admin routes (separate auth systems)
  [ok]   a tenant user's credentials are refused on the admin login

-- 9. Platform admin panel (DoD 12-18) --
  [ok]   the admin token is refused on tenant routes
  [ok]   admin lists every organization (plan, seats, usage, billing state)
  [ok]   admin opens org A
  [ok]     ...sees its 3 users
  [ok]     ...and recent activity
  [ok]     ...with its billing state
  [ok]     ...and the estimated AI cost of its draft is recorded (brief feature 4: usage and cost)
  [ok]   admin raises org A's seat limit to 10
  [ok]     ...and org A can invite again: the change took effect
  [ok]   AI draft limit: with 1 allowed and 1 used, the next draft is stopped (DoD 7)
  [ok]     ...with a clear message
  [ok]   admin sets org B to PRO
  [ok]     ...org B now has the Pro limits: 25 seats
  [ok]     ...and 1000 AI drafts
  [ok]   admin sets org B back to FREE; the limits come back
  [ok]     ...3 seats again
  [ok]   admin suspends org B
  [ok]     ...its users are refused on their very next request
  [ok]     ...and cannot log in
  [ok]   admin re-enables org B
  [ok]     ...and its users are back
  [ok]   admin suspends one user (agent 1)
  [ok]     ...their existing session is refused at once
  [ok]     ...and they cannot log in even with the right password
  [ok]     ...while other users of the same organization are unaffected
  [ok]   admin resumes agent 1
  [ok]     ...and they can log in again
  [ok]   admin permanently deletes agent 2
  [ok]     ...their token stops working immediately
  [ok]     ...and tickets written by others in the organization stay readable
  [ok]   admin cannot delete an organization's only owner
  [ok]   admin cannot delete a user through the wrong organization's URL (404)
  [ok]   admin cancels a pending invite
  [ok]     ...and its link no longer works
  [ok]   admin creates a user while the organization has pending invites: allowed
  [ok]   admin can create an OWNER (a tenant owner cannot)
  [ok]     ...who joins as OWNER
  [ok]   admin changes a role
  [ok]   admin cannot demote an organization's sole remaining owner
  [ok]   admin reads the AI settings
  [ok]     ...with the list prices used for cost estimates
  [ok]     ...and this month's platform-wide usage and cost
  [ok]   admin turns AI drafts off
  [ok]     ...and drafts are refused (503) for every organization
  [ok]   admin restores the AI setting
  [ok]   admin reads recent log entries
  [ok]     ...and there are entries (the actions above were logged)
  [ok]   a bad log level is rejected (400)
  [ok]   admin searches users across organizations
  [ok]     ...and finds the users
  [ok]     ...and the response includes no password hash
  [ok]   admin's Send test alert answers
  [ok]     ...and says whether Sentry is configured on this server (false)
  [skip] Sentry delivery: no SENTRY_DSN on this server (set it in backend/.env to exercise a real send)
  [ok]   admin reads the contact-Deskly messages
  [ok]   admin resolves a message

-- 10. Brute-force protection (feature 1) --
  ... waiting 62s so the login rate limit window is clean for this check
  [ok]   5 wrong passwords in a row each answer 401
  [ok]   the account is now locked: even the CORRECT password is refused (429)
  [ok]     ...with a retry-after hint

== 144 passed, 0 failed, 1 skipped ==

NOT checked by this script (see docs/qa-checklist.md for how each is covered or why not):
  - Browser UI: pages, dialogs, layout. Covered only by component tests (Testing Library); no real-browser run.
  - A real Stripe upgrade: paying through hosted Checkout with a test card, then the webhook upgrading the plan.
    Needs a browser and `stripe listen`; this script proves checkout creation, role gating and bad-signature rejection.
  - A downgrade of a Stripe-backed subscription (same reason).
  - The quality of an AI draft (only that one is produced, counted, limited, and isolated per organization).
  - Real email delivery (none is wired up: links are shown on screen, as the brief allows).
  - A real 5xx reaching Sentry. The wiring (a 500 is reported once, a 4xx never is, secrets scrubbed) is proven by integration
    tests with the SDK mocked. This script sends a real test event only when the server has a SENTRY_DSN.
  - That an alert email arrives. That depends on your Sentry alert rule, which lives in Sentry, not here.
  - The live URL, the CI pipeline run, and the deploy: not set up yet.
  - Load, and token refresh after 15 minutes of real time (covered by unit tests with mocked time).
script exit code: 0
```
