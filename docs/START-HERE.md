# Start here

Deskly: a multi-tenant helpdesk with AI reply drafts, Stripe billing and a
platform admin panel. This page is the shortest path to running it, checking it,
and finding the write-up.

- **Live frontend:** https://deskly-helpdesk.vercel.app
- **Live API:** https://deskly-helpdesk.157-245-133-105.sslip.io (try `/health`)
- **Platform admin login:** in the hand-in message (the password is not in the repo).
  Sign in at `/admin/login`.
- **Customer demo logins** (seeded, Free and Pro plans): see the table below.

## Run it locally (needs Node 22 and Docker)

```bash
npm install
npm run setup      # env files with fresh JWT secrets, Postgres in Docker, migrations, demo data
npm run dev        # API on http://localhost:4000, web on http://localhost:5173
```

Run the tests (unit and integration against a real Postgres, then the frontend):

```bash
npm test
```

`npm run setup` is safe to run again: it never overwrites an env file and never
reseeds a database that already has data. Optional keys (`GEMINI_API_KEY`,
`STRIPE_*`, `SENTRY_DSN`) can stay blank: those features then say they are not
configured and everything else works. The details are in `backend/.env.example`.

Checked, not assumed (see [verification-report.md](verification-report.md)):
a fresh clone in a clean Linux container runs `npm run setup` twice and
`npm run dev`, the API and web both answer, and both demo logins sign in.

| Login | Email | Password | Plan |
|---|---|---|---|
| Customer owner | `owner@acme-demo.test` | `DemoOwnerPass!2024` | Free |
| Customer agent | `agent@acme-demo.test` | `DemoAgentPass!2024` | Free (owner actions are refused) |
| Customer owner | `owner@globex-demo.test` | `DemoOwnerPass!2024` | Pro |
| Platform admin (local seed) | `admin@deskly.dev` | `DesklyAdminDemo!2024` | |

## Check it

| What | How |
|---|---|
| The brief's definition of done, item by item, with how each is verified | [qa-checklist.md](qa-checklist.md) |
| The recorded results of the last full check, and what was not checked | [verification-report.md](verification-report.md) |
| The running API, end to end (about 2 minutes) | `npm run verify:e2e` |
| The deployed site (no credentials, creates two labelled test organizations) | `SITE=https://deskly-helpdesk.vercel.app API=https://deskly-helpdesk.157-245-133-105.sslip.io npm run verify:live` |

## The write-up (required by the brief)

| Required | Where |
|---|---|
| Tech stack, why, and what was ruled out | [tech-stack.md](tech-stack.md) |
| A diagram of how it fits together (system, sign in, password reset, organization scoping, AI draft, Stripe webhook, admin panel, data model) | [architecture.md](architecture.md) |
| What was cut and why, plus every judgment call | [decisions.md](decisions.md), sections 12, 17 and 18 |
| How AI coding agents were used | [decisions.md](decisions.md) section 20 |
| How it is deployed, and the one-time setup | [deploy.md](deploy.md) |

## Things you should know first

- **The API runs on a paid droplet.** The brief asks for free hosting. Everything
  else is on a free tier. Reasoning and the alternative that was ruled out are in
  decisions section 21.
- **Password reset needs no email**, so anyone who knows an email address can
  reset that account. That is a deliberate demo trade-off with no email service
  (decisions section 23), and the stricter behavior is built and tested behind
  `EMAIL_DELIVERY=none`.
- **Invite links are shown on screen**, once, because no email is sent.
- **Roles are owner and agent.** There is no separate admin role between them
  (decisions sections 9 and 11); the platform admin is a separate system.
- **Not verified by me:** a real Stripe payment through the live webhook, and
  anything visual in a browser. Both are listed in the verification report.
