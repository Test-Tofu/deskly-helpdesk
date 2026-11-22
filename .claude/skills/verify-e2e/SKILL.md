---
name: verify-e2e
description: Run the repeatable end-to-end QA pass against the running Deskly backend (docs/qa-checklist.md) and report what passed, what failed, and what was not checked, instead of re-deriving a QA plan from scratch each time.
---

# Verify Deskly end to end

This is feature 9 ("a documented and repeatable way to check the running app end
to end; show what you checked and what you did not") made executable.

## Steps

1. Make sure the stack is actually running, do not assume it is:
   ```bash
   docker compose ps                          # postgres should be healthy
   curl -s http://localhost:4000/health       # {"status":"ok"}
   ```
   If something is down: `npm run dev:db`, `npm run --workspace backend prisma:migrate:deploy`,
   `npm run --workspace backend prisma:seed` (creates the demo data and the platform admin), then `npm run dev:backend`.
   Prefer a development or test database: the run creates real, timestamped organizations.

2. Run the automated half:
   ```bash
   npm run verify:e2e
   ```
   About two minutes: it paces itself under the login rate limit and waits one
   minute before the lockout check. It covers sign-up and sessions, password
   reset and change, tickets and isolation, invites and seats, AI drafts,
   billing gating, contact-Deskly, the security checks (headers, CORS,
   validation, safe errors), the whole admin panel, and brute-force lockout.
   It ends with `N passed, M failed, K skipped` and a "NOT checked" list.

3. Walk what the script cannot: the manual browser walk at the end of
   `docs/qa-checklist.md` (real Stripe payment, the UI, silent refresh after
   15 minutes). Say plainly which of those you did and did not do.

4. Report in this shape, not a wall of prose:
   - The script's own summary line, and any `[FAIL]` lines verbatim.
   - Which manual items you walked, which you did not.
   - Anything in `docs/qa-checklist.md` that is stale (names a route or field that no longer exists). Fix it in the same change.

5. If you added a route or feature since the last run, add its check to
   `scripts/verify-e2e.sh` and its row to the checklist in the same commit. The
   script and the checklist are meant to grow with the feature list, not lag behind it.
   To record a run, update `docs/verification-report.md` with the real output.
