import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Vitest's globalSetup runs once, in its own process context, before any
// test file. It does NOT share process.env with setupFiles/test files, so
// it resolves its own copy of the test database URL here.
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://deskly_test:deskly_test_password@localhost:5433/deskly_test";

export default async function globalSetup() {
  // `prisma db push` (not migrate deploy) deliberately: the test db is
  // ephemeral (tmpfs, see docker-compose.yml) and recreated by this run, so
  // there's no migration history to replay — just sync the current schema.
  execSync("npx prisma db push --accept-data-loss --skip-generate", {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: "inherit"
  });
}
