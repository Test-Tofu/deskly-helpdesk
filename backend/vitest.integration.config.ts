import { defineConfig } from "vitest/config";

// Integration tests: real Fastify app + real Postgres (the postgres-test
// container, see docker-compose.yml). Run sequentially (fileParallelism:
// false) because every test file shares one database and truncates tables
// between tests — parallel files would race each other's truncation.
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 30000,
    fileParallelism: false,
    globalSetup: ["test/integration/globalSetup.ts"],
    setupFiles: ["test/integration/setupEnv.ts"]
  }
});
