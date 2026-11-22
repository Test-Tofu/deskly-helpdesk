-- Platform admin can suspend a user (blocked from the app, data kept).
ALTER TABLE "users" ADD COLUMN "suspended" BOOLEAN NOT NULL DEFAULT false;

-- Deleting a user must not be blocked by, or delete, the tickets and
-- comments they wrote: the author becomes NULL ("deleted user").
ALTER TABLE "tickets" ALTER COLUMN "createdByUserId" DROP NOT NULL;
ALTER TABLE "tickets" DROP CONSTRAINT "tickets_createdByUserId_fkey";
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "comments" ALTER COLUMN "authorUserId" DROP NOT NULL;
ALTER TABLE "comments" DROP CONSTRAINT "comments_authorUserId_fkey";
ALTER TABLE "comments" ADD CONSTRAINT "comments_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
