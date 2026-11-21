// Unit tests never touch a real database but still import modules that
// transitively import src/env.ts, which validates process.env at import
// time — so these need to exist even though DATABASE_URL is never used.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://unused:unused@localhost:5432/unused";
process.env.JWT_TENANT_ACCESS_SECRET = "test-tenant-access-secret-at-least-32-chars-long";
process.env.JWT_TENANT_REFRESH_SECRET = "test-tenant-refresh-secret-at-least-32-chars-long";
process.env.JWT_ADMIN_ACCESS_SECRET = "test-admin-access-secret-at-least-32-chars-long!!";
process.env.JWT_ADMIN_REFRESH_SECRET = "test-admin-refresh-secret-at-least-32-chars-long!";
process.env.CORS_ORIGIN = "http://localhost:5173";
process.env.EMAIL_DELIVERY = "console";
