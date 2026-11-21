-- AlterTable
ALTER TABLE "invites" ADD COLUMN     "invitedByAdminId" TEXT,
ALTER COLUMN "invitedByUserId" DROP NOT NULL;

