# Architecture

How the parts fit together, and how a request moves through them: sign in,
organization scoping, an AI draft, a Stripe webhook, and the admin panel
(`brief/required-writeup.md`). The diagrams are Mermaid, which GitHub renders.
Why each part was chosen, and what was ruled out, is in
[`decisions.md`](decisions.md).

## The system

```mermaid
flowchart LR
  subgraph Browser
    SPA["React SPA<br/>(Vite, Tailwind)"]
  end

  subgraph Vercel
    Static["Static frontend<br/>SPA rewrite + security headers<br/>built on every push to main"]
  end

  subgraph Droplet["DigitalOcean droplet (Ubuntu)"]
    Proxy["nginx<br/>HTTPS from Let's Encrypt on an sslip.io name<br/>overwrites X-Forwarded-For"]
    API["Fastify API (Node, TypeScript)<br/>run by pm2, listens on 127.0.0.1 only"]
    DB[("PostgreSQL 16 in Docker<br/>127.0.0.1 only")]
  end

  Stripe["Stripe<br/>Checkout + webhooks"]
  Gemini["Google Gemini API<br/>AI drafts"]
  Sentry["Sentry<br/>one alert per new error"]
  GH["GitHub Actions<br/>lint, typecheck, tests, build,<br/>then deploy only if green"]

  SPA -->|"loads"| Static
  SPA -->|"JSON over HTTPS<br/>Bearer access token"| Proxy
  Proxy -->|"127.0.0.1"| API
  API -->|"Prisma"| DB
  API -->|"x-goog-api-key header"| Gemini
  API -->|"create Checkout session,<br/>retrieve subscription"| Stripe
  Stripe -->|"signed webhook"| API
  SPA -.->|"redirect to hosted checkout"| Stripe
  API -->|"5xx errors, scrubbed"| Sentry
  SPA -.->|"render crashes, URLs stripped"| Sentry
  GH -->|"SSH: scripts/deploy-backend.sh"| Droplet
  GH -.->|"push to main: Vercel builds it"| Vercel
```

Two things matter most in this layout. The browser only ever talks to our API
(never to Gemini or to the database), so the AI key and every secret stay on the
server. And the tenant API and the platform-admin API are two separate
authentication systems that share a process but not a table, a secret, or a
middleware.

## Layers inside the API

```mermaid
flowchart TB
  Req["HTTP request"] --> Sec["helmet headers, CORS allow-list,<br/>global rate limit"]
  Sec --> Route{"Which route group?"}
  Route -->|"/auth/*  public"| Auth["Auth routes<br/>argon2, lockout, JWT"]
  Route -->|"/tickets, /invites, /billing,<br/>/support, /ai"| TA["authenticate()<br/>verify JWT, then look up the user<br/>and organization in the database"]
  Route -->|"/admin/*"| AA["authenticateAdmin()<br/>separate secret, typ=admin_access"]
  TA --> RR["requireRole('OWNER') where needed"]
  RR --> Zod["zod validates body, query, URL ids"]
  Zod --> FO["forOrg(organizationId)<br/>scoped Prisma client"]
  AA --> Zod2["zod validates input"]
  Zod2 --> RAW["rawDb: cross-organization access,<br/>only in src/admin and infrastructure"]
  FO --> PG[("PostgreSQL")]
  RAW --> PG
  Auth --> PG
  PG --> Err["central error handler:<br/>generic message to the client,<br/>detail to the audit log (secrets redacted)"]
```

## Sign in, and keeping the session alive

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as Postgres
  B->>A: POST /auth/login {email, password}
  A->>D: find user(s) by email
  Note over A: unknown email still runs an argon2 verify<br/>against a decoy hash (same timing, same message)
  A->>A: account locked? (5 failures = 15 minutes)
  A->>A: argon2 verify password
  A->>D: store refresh token HASH
  A-->>B: access token (15 min) + refresh token (30 days)
  B->>A: GET /tickets  (Bearer access token)
  A->>D: user + organization still active? role from the DB
  A-->>B: 200 (scoped to the token's organization)
  Note over B,A: 15 minutes later
  B->>A: GET /tickets  (expired token)
  A-->>B: 401
  B->>A: POST /auth/refresh {refresh token}  (one shared call)
  A->>D: revoke the old token, store the new hash
  A-->>B: new access + refresh token
  B->>A: GET /tickets  (retried once, succeeds)
```

A refresh token is single use: it rotates every time. If the refresh is
rejected (revoked, expired, password changed elsewhere) the browser clears its
session and shows the login page with an explanation.

## Password reset without email (demo mode)

No email service exists, so the reset runs on one page. This is a deliberate demo
trade-off, explained in [decisions 23](decisions.md): without a mailbox to prove
ownership, anyone who knows an email can reset that account. With
`EMAIL_DELIVERY=none` (what a real email provider would use) the same endpoint
answers identically for any email and returns no token.

```mermaid
sequenceDiagram
  participant B as Browser (/forgot-password)
  participant A as Fastify API
  participant D as PostgreSQL

  B->>A: POST /auth/password-reset/request {email}
  Note over A: rate limited, 5 a minute per IP
  A->>D: find accounts with that email (with organization name)
  alt no account has that email
    A-->>B: 404 "No account found with that email."
  else one or more accounts
    A->>D: per account: store SHA-256 hash of a one-time token and an expiry
    A-->>B: 200 {accounts: [{organizationName, resetToken}]}
    Note over B: if several organizations, ask which one
    B->>A: POST /auth/password-reset/confirm {token, newPassword}
    A->>D: match the token hash and expiry, store the new password hash,<br/>clear the token, revoke every session of that account
    A-->>B: 200 "Password updated"
  end
```

## Organization scoping: why one organization can never see another's data

```mermaid
flowchart LR
  T["Bearer token"] --> V["verify signature"]
  V --> L["load the user row:<br/>organizationId, role, suspended"]
  L --> RO["req.tenantUser<br/>{ id, organizationId, role }<br/>(the ONLY source of the organization)"]
  RO --> F["forOrg(organizationId)"]
  F --> Q["every read, update and delete on a tenant model<br/>gets WHERE organizationId = ? injected;<br/>every create gets organizationId forced"]
  U["ticket id from the URL"] --> O["findOwnedOrNull(id, organizationId)"]
  O -->|"not found in this org"| NF["404: identical to 'does not exist'"]
```

The organization id never comes from a request body or URL. A guessed id from
another organization simply matches no row inside the scoped query, so the
answer is a 404 that reveals nothing. This is enforced by the client itself,
not by each handler remembering a filter, and it is tested in
`multitenancy.test.ts`, `security.test.ts` and the e2e script.

## An AI draft

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as Postgres
  participant G as Gemini
  B->>B: "Draft reply with AI" -> confirm dialog (shows monthly usage)
  B->>A: POST /tickets/:id/draft
  A->>D: platform setting: AI enabled? which provider and model?
  A->>D: ticket belongs to this organization? (else 404)
  A->>A: provider configured? (else 503, no quota spent)
  Note over A,D: under the per-organization advisory lock
  A->>D: count this month's drafts vs the plan limit
  alt limit reached
    A-->>B: 403 "used all N AI drafts this month"
  else a slot is free
    A->>D: reserve one usage row (succeeded=false)
  end
  A->>D: load ticket + comments (this organization only)
  A->>G: system prompt + fenced ticket text<br/>(retry transient 5xx up to 3 attempts, 20 s timeout)
  alt Gemini answers
    G-->>A: reply text + token counts
    A->>D: mark the row succeeded, store tokens
    A-->>B: 200 { draft, used, limit }
  else it fails or times out
    A->>D: delete the reservation (no quota burned)
    A->>D: audit log (status only, never the prompt)
    A-->>B: 502 generic "try again"
  end
```

The prompt is built only from the one ticket the caller owns, so another
organization's text can never reach it. The draft is returned as editable text;
nothing is posted until a person submits it as a comment.

## Billing and the Stripe webhook

```mermaid
sequenceDiagram
  participant O as Owner (browser)
  participant A as API
  participant S as Stripe
  participant D as Postgres
  O->>A: POST /billing/checkout-session  (OWNER only)
  A->>S: create customer (once) + Checkout Session
  A-->>O: Stripe-hosted checkout URL
  O->>S: pays with a test card
  S-->>O: redirect back to /billing
  S->>A: POST /billing/webhook  (signed)
  A->>A: verify the signature against the RAW body<br/>(bad signature: 400)
  A->>S: retrieve the subscription (real status, not the event's claim)
  alt status is active
    A->>D: plan = PRO, 25 seats, 1000 drafts
  else not paid yet
    A->>D: record the billing state only
  end
  Note over O,A: Downgrade is synchronous: the API cancels the<br/>subscription and updates the plan from Stripe's own response
```

The webhook is the source of truth for anything that happens on Stripe's
hosted page. Plan limits are always enforced by us (seat check at accept time,
draft count at request time), never by trusting the browser.

## The platform admin panel

```mermaid
flowchart LR
  AL["POST /admin/auth/login<br/>PlatformAdmin table, own JWT secret,<br/>refresh token valid 7 days"] --> AT["admin access token (15 min)"]
  AT --> AUTH["authenticateAdmin()"]
  AUTH --> OPS["organizations: list, open, plan, limits, suspend<br/>users: list, role, suspend, delete<br/>invites: create, cancel<br/>AI settings, errors, support messages"]
  OPS --> RAW["rawDb (cross-organization)"]
  RAW --> PG[("PostgreSQL")]
  TT["a tenant token"] -.->|"401: wrong secret and wrong typ"| AUTH
```

A platform admin is not a user of any organization. It lives in its own table
with its own secret, so a tenant token can never be replayed against `/admin`
and an admin token never works on a tenant route.

## Data model (the parts that matter)

```mermaid
erDiagram
  Organization ||--o{ User : has
  Organization ||--o{ Ticket : owns
  Organization ||--o{ Invite : issues
  Organization ||--o{ AiUsageEvent : records
  Organization ||--o{ SupportMessage : sends
  User ||--o{ Ticket : "created (kept if the user is deleted)"
  User ||--o{ Comment : "wrote (kept if the user is deleted)"
  Ticket ||--o{ Comment : has
  Ticket ||--o{ AiUsageEvent : "drafts for"
  PlatformAdmin ||--o{ AdminRefreshToken : holds
  User ||--o{ RefreshToken : holds
```

`PlatformAdmin` shares no table with `User`. `PlatformSetting` (one row) holds
the AI on/off, provider and model. `AuditLog` is what the admin Errors page reads.
