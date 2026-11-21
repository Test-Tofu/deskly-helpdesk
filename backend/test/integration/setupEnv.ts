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

// Fake, non-functional Stripe test credentials — the "stripe" package
// itself is mocked in test/integration/billing.test.ts, so these never
// reach a real network call, but src/env.ts/src/billing/routes.ts need
// something non-empty here or every billing test would 503.
process.env.STRIPE_SECRET_KEY = "sk_test_fake_key_for_tests";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_fake_secret_for_tests";
process.env.STRIPE_PRICE_ID_PRO = "price_fake_pro_plan_for_tests";
