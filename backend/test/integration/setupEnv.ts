// Runs before each integration test file's own imports resolve, so
// src/env.ts (which validates process.env at import time) sees these
// values rather than whatever's in the developer's shell/.env.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://deskly_test:deskly_test_password@localhost:5433/deskly_test";
process.env.JWT_TENANT_ACCESS_SECRET = "test-tenant-access-secret-at-least-32-chars-long";
process.env.JWT_TENANT_REFRESH_SECRET = "test-tenant-refresh-secret-at-least-32-chars-long";
process.env.JWT_ADMIN_ACCESS_SECRET = "test-admin-access-secret-at-least-32-chars-long!!";
process.env.JWT_ADMIN_REFRESH_SECRET = "test-admin-refresh-secret-at-least-32-chars-long!";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.EMAIL_DELIVERY = "console";
