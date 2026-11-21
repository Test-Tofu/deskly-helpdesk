-- No existing ADMIN rows at the time of this migration (checked), but
-- guard anyway: anything still ADMIN becomes AGENT rather than failing
-- the enum swap below.
UPDATE "users" SET "role" = 'AGENT' WHERE "role" = 'ADMIN';
UPDATE "invites" SET "role" = 'AGENT' WHERE "role" = 'ADMIN';

-- Postgres has no direct "remove enum value" — recreate the type instead.
-- The column default must be dropped before the type change (a default
-- expression typed as the OLD enum can't be auto-cast) and re-added after.
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TYPE "OrgRole" RENAME TO "OrgRole_old";
CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'AGENT');
ALTER TABLE "users" ALTER COLUMN "role" TYPE "OrgRole" USING ("role"::text::"OrgRole");
ALTER TABLE "invites" ALTER COLUMN "role" TYPE "OrgRole" USING ("role"::text::"OrgRole");
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'AGENT';
DROP TYPE "OrgRole_old";
