---
name: schema-change
description: Change the Prisma schema and write a migration that is verified, not just assumed. Use for any edit to backend/prisma/schema.prisma.
---

# Change the database schema

`prisma migrate dev` is interactive and does not work non-interactively here, and
the integration tests build their database with `db push`. So a passing test run
proves the SCHEMA works, not that your MIGRATION produces it. Verify the migration itself.

## Steps

1. Edit `backend/prisma/schema.prisma`. Think about existing rows: a new required column needs a default; a relation to `User` follows rule 12 in `AGENTS.md` (do not block or cascade away history).
2. Write the SQL by hand in `backend/prisma/migrations/<UTC timestamp>_<name>/migration.sql` (a timestamp later than every existing folder). Match Prisma's constraint names (`tickets_createdByUserId_fkey`, `<table>_<column>_idx`).
3. Regenerate the client: `cd backend && npx prisma generate`. On Windows, stop the dev servers first (they lock the engine DLL).
4. Fix what the compiler now reports (`npm run typecheck --workspace backend`); nullability changes surface here.
5. **Apply and diff.** Docker must be up (`npm run dev:db`):
   ```bash
   npm run --workspace backend prisma:migrate:deploy
   cd backend && npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script
   ```
   The diff must print `-- This is an empty migration.` Anything else means the SQL and the schema disagree: fix the SQL.
6. Run `npm run test:backend` (integration tests recreate the test database from the schema).
7. If the change adds a tenant table, add it to `TENANT_SCOPED_MODELS` in `backend/src/db.ts` and extend `resetDatabase()` in `backend/test/integration/helpers.ts`.
8. Tell the user what to run: `prisma migrate deploy` and `prisma generate` in `backend`, then restart the backend. (Deploys run `migrate deploy` automatically via `scripts/deploy-backend.sh`.)
