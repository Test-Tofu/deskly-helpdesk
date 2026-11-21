import { defineConfig } from "vitest/config";

// Unit tests: pure functions only (password hashing, JWT, lockout math,
// slugify). No network, no database — this is the "gate test" lane from
// CLAUDE.md, meant to run in well under 2s on every commit.
export default defineConfig({
  test: {
    include: ["test/unit/**/*.test.ts"],
    environment: "node",
    testTimeout: 5000,
    setupFiles: ["test/unit/setupEnv.ts"]
  }
});
