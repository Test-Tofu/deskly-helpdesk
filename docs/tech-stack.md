# Tech stack, why, and what was ruled out

The brief asks for "what you chose for each part, why, and what you considered
and ruled out". This is that page, one row per part. Every "ruled out" entry is
one the decision log records; where nothing was compared the row says so rather
than inventing a comparison. The reasoning behind each row is in
[`decisions.md`](decisions.md) (linked by number), and how the parts connect is
in [`architecture.md`](architecture.md).

| Part | Choice | Why | Considered and ruled out | Decision |
|---|---|---|---|---|
| Language | TypeScript on Node 22, front and back | One language across the codebase, and the type checker is a CI gate. | Not compared against other languages: the React/Vite/TypeScript frontend was given. | Stack |
| Frontend | React, Vite, Tailwind, React Router | Given by the starter, not re-litigated. Components are tested with Testing Library. | Nothing compared. | Stack |
| API framework | Fastify (with `@fastify/helmet`, `cors`, `rate-limit`) | Its plugins cover most of the security feature without hand-written middleware, and it is fast. | NestJS (more structure and boilerplate than one developer needs here). Express (fine, but Fastify costs nothing extra). | Stack |
| Input validation | Zod on every route | One schema gives runtime validation and the TypeScript type. | Hand-written checks (AGENTS.md rule 4 forbids them where a schema fits). | 15 |
| Database | PostgreSQL 16 in Docker, on the same droplet as the API | Relational data with real constraints and transactions (seat limits and the zero-owner rule rely on an advisory lock). | Supabase: a second vendor and a vendor-specific API for no cost or operational benefit. | Stack, 21 |
| ORM | Prisma | Typed queries, hand-checked migrations, and a client extension that can scope every query. | Nothing compared. | 3 |
| Multitenancy | One database, an `organizationId` on every tenant row, enforced by a Prisma client extension (`forOrg`) | The client itself cannot make an unscoped tenant query, so isolation is true by construction, not by remembering a `where` clause. Proven by integration tests and by the live check. | Trusting each route to add `where organizationId` (one missed line is a data leak). Postgres row-level security as a second layer (deferred). A database per organization (a funding question, see 17). | 3, 17 |
| Passwords | Argon2id | Memory-hard, OWASP's current default. | bcrypt. | Stack |
| Sessions | Short-lived JWT access token, rotating refresh token stored only as a hash, silent refresh in the browser | Stateless checks per request and revocable sessions, with no session token in a URL. The role is still re-read from the database on every request. | Refreshing on a timer (wakes idle tabs). httpOnly cookies (needs a backend contract change, listed as what I would do next). | 4, 14, 15 |
| Platform admin | A separate table, separate JWT secrets, separate middleware | "Separate from customer logins" is a structural fact, not a runtime check. | One user table with an `isAdmin` role. | 1, 5 |
| Billing | Stripe Checkout (hosted page) in test mode, plus signed webhooks | No card data touches our servers. Signup stays free and upgrading is an in-app button, which is what a reviewer tries. | Pay first, then an admin hand-provisions the login (removes self-serve signup). | 10 |
| AI drafts | Google Gemini `gemini-3.1-flash-lite` over REST, behind an `AiProvider` interface, with a monthly quota and recorded cost | Free tier with no card, and swapping the model is a setting plus one class. | Local Claude Code (only works on the developer's machine). A paid hosted API as the default. A self-hosted open model (needs a GPU host). | 13, 19 |
| Error alerting | Sentry, with request data collection switched off and a per-error throttle | Groups a thousand identical errors into one issue and alerts once. Free plan. | A home-made email or Slack alert (dedup, rate limits and history would all be ours). Log-based alerting with Loki and Grafana (more infrastructure). | 19 |
| Email | None. Invite links are shown on screen. Password reset is a no-email demo flow | There is no email service, and the brief allows on-screen links. | Sending real email: with more time, EmailJS. Not built and not tested. | 9, 23 |
| Hosting, frontend | Vercel, deployed by its Git integration on every push to `main` | Free tier, SPA rewrite and security headers in `vercel.json`. | The CI Vercel deploy job exists but is left off (it would deploy twice). | 13 |
| Hosting, API | A DigitalOcean droplet: nginx with a Let's Encrypt certificate on a free `sslip.io` name, pm2 for the Node process, loopback-only API and database | Already owned, full control, no domain to buy. | A free-tier PaaS (Render, Fly.io): sleeps or limits the database. **The droplet is not free hosting.** It is an existing cost, a deliberate exception to the brief's free-hosting rule. | 21 |
| CI/CD | GitHub Actions: lint, typecheck, unit and integration tests against a real Postgres, frontend build, then a deploy gated on all of them | The deploy path only runs when checks are green. The workflow file itself has a test. | Having CI write every secret to the server (a leaked CI token would expose all of them). Secrets stay on the droplet. | 21, 22 |
| Tests | Vitest for unit and integration tests, Testing Library for components, a curl-based end-to-end script, and a smoke script for the live site | Integration tests run the real app against real Postgres, because tenant isolation is a database behavior and a mock would not prove it. | Mocking the database for the isolation tests. | AGENTS.md, 15 |
| Logging | pino through Fastify, with secret redaction, plus an audit-log table | Structured logs that never contain a password, token or hash (tested). | Nothing compared. | 15 |

## What this stack costs, honestly

- **The droplet is a paid resource**, so the brief's "free hosting" rule is not
  met for the API. Everything else (Vercel, Sentry, Gemini, Stripe test mode,
  GitHub Actions) is on a free tier.
- **The Gemini free tier may use prompts for training** and is rate limited. It
  is fine for demo tickets, not for real customer data.
- **Tokens live in `localStorage`**, not an httpOnly cookie. That is a real XSS
  exposure, accepted and written down in decision 4.
- **Password reset needs no email** in demo mode, which means anyone who knows an
  email can reset that account. Decision 23 explains why that is acceptable for
  this submission and what replaces it.
