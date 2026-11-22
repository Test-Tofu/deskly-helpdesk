---
name: new-tenant-route
description: Checklist for adding an API route that tenant users call (anything an organization member hits). Use before writing the handler so scoping, validation, roles, errors and tests are not forgotten.
---

# Add a tenant-facing route

Every item below exists because getting it wrong is a security bug in a
multitenant app (see the rules in `AGENTS.md`). Work through them in order.

## 1. Decide who may call it

- Any signed-in member: just `authenticate` (registered once per route group with `app.addHook("preHandler", authenticate)`).
- Owner only: add `requireRole("OWNER")` (`backend/src/middleware/requireRole.ts`). There is no org-scoped admin role; the platform admin is a different system.
- New route group? Register it with `await app.register(registerXRoutes)` in `backend/src/app.ts` so its hooks stay encapsulated.

## 2. Validate everything with zod before touching the database

- Body and query: a schema next to the route (`schemas.ts`) and `safeParse`; 400 with the field errors on failure.
- URL ids: `idParamSchema` from `backend/src/lib/params.ts` (a bad id is a 404). Never `req.params as {...}`.
- Unknown keys are stripped by zod; never spread `req.body` into a Prisma call.

## 3. Scope every query to the caller's organization

- Get the organization from `req.tenantUser!.organizationId`, never from the body or URL.
- Use `forOrg(organizationId)` (`backend/src/db.ts`), not `rawDb`. If the model is new and carries `organizationId`, add it to `TENANT_SCOPED_MODELS`.
- An id from the URL: `findOwnedOrNull(db, "model", organizationId, id)`; if null, answer 404 (the same answer as "does not exist").
- A table without `organizationId` (like Comment) is reached only through a parent you just proved the caller owns.

## 4. Anything with a limit: check and take under the lock

Seats, drafts, any quota: do the check and the write inside one `withOrgLock(organizationId, ...)`. A check followed by a separate write races.

## 5. Errors and logging

- Client gets a generic message; detail goes to `recordEvent()`. No `catch` that reformats an error for the client.
- Never log a password, token, prompt or ticket text. Context passed to `recordEvent` is redacted by key (`SENSITIVE_KEY_PATTERN`).

## 6. Tests (same commit)

- Integration test in `backend/test/integration/`: the happy path, 400 on a bad body, 404 on another organization's id, 403 for the wrong role, 401 with no token, and a concurrency test if there is a limit.
- Extend `scripts/verify-e2e.sh` and the row in `docs/qa-checklist.md`.
- If the frontend calls it: add the client function using `fetchWithAuth` (never a raw `fetch` with a Bearer header) and a component test for the happy path and for the error text.

## 7. Before you call it done

`npm run lint:backend`, `npm run typecheck --workspace backend`, `npm run test:backend`. State what you ran.
