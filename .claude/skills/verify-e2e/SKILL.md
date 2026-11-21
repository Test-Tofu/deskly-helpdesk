---
name: verify-e2e
description: Run the repeatable end-to-end QA pass against the running Deskly backend (docs/qa-checklist.md), reporting pass/fail per item instead of re-deriving a QA plan from scratch each time.
---

# Verify Deskly end to end

This is feature 9 ("a documented and repeatable way to check the running
app end to end") made executable instead of just written down.

## Steps

1. Make sure the stack is actually running — do not assume it is:
   ```bash
   docker compose ps          # postgres should be healthy
   curl -s http://localhost:4000/health  # should return {"status":"ok"}
   ```
   If either is down, start it (`npm run dev:db`, then
   `npm run --workspace backend prisma:migrate` if this is a fresh
   database, then `npm run dev:backend`) before continuing.

2. Run the automated half:
   ```bash
   npm run verify:e2e
   ```
   This runs `scripts/verify-e2e.sh`, which exercises signup, tenant
   isolation, password reset, and admin-login separation against the live
   API and prints a pass/fail line per check. It creates real data (timestamped
   emails, so reruns don't collide) — do not run it against a database you
   care about keeping clean; the seeded demo data from `prisma:seed` is left
   alone.

3. Open `docs/qa-checklist.md` and walk every item the script does NOT
   cover (marked `[manual]` or "not yet built"). For anything not yet
   built, confirm it's listed under `docs/decisions.md` §4 ("what was cut")
   rather than silently missing.

4. Report back in this shape, not a wall of prose:
   - `N passed, M failed` from the script's own summary line.
   - Which checklist items are still manual-only and whether you walked
     them this pass.
   - Any checklist item that is stale (references a route/field that no
     longer exists) — fix `docs/qa-checklist.md` in the same change that
     fixes the drift, don't just note it.

5. If you added a new route or feature since the last run, add its
   checklist item AND its `scripts/verify-e2e.sh` check in the same
   commit — this skill and the checklist are supposed to grow with the
   feature list, not lag behind it.
