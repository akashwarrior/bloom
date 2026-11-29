-- CreateEnum
CREATE TYPE "HomeTheme" AS ENUM ('Meadow', 'Panorama', 'Dock');

-- DropIndex
DROP INDEX "Project_userId_updatedAt_idx";

-- DropIndex
DROP INDEX "ProjectRevision_projectId_createdAt_idx";

-- DropIndex
DROP INDEX "CreditTransaction_userId_createdAt_idx";

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "starredAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "UserPreferences" (
    "userId" TEXT NOT NULL,
    "homeTheme" "HomeTheme" NOT NULL DEFAULT 'Meadow',
    "homeRecents" BOOLEAN NOT NULL DEFAULT true,
    "homeMotion" BOOLEAN NOT NULL DEFAULT true,
    "completionSound" BOOLEAN NOT NULL DEFAULT true,
    "completionNotification" BOOLEAN NOT NULL DEFAULT false,
    "productEmails" BOOLEAN NOT NULL DEFAULT true,
    "reduceMotion" BOOLEAN NOT NULL DEFAULT false,
    "earlyAccess" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPreferences_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "Project_userId_updatedAt_id_idx" ON "Project"("userId", "updatedAt", "id");

-- CreateIndex
CREATE INDEX "Project_userId_createdAt_id_idx" ON "Project"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Project_userId_title_id_idx" ON "Project"("userId", "title", "id");

-- CreateIndex
CREATE INDEX "Project_userId_starredAt_updatedAt_id_idx" ON "Project"("userId", "starredAt", "updatedAt", "id");

-- CreateIndex
CREATE INDEX "ChatRun_projectId_status_leaseExpiresAt_idx" ON "ChatRun"("projectId", "status", "leaseExpiresAt");

-- CreateIndex
CREATE INDEX "ProjectRevision_projectId_createdAt_id_idx" ON "ProjectRevision"("projectId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "CreditTransaction_userId_kind_createdAt_idx" ON "CreditTransaction"("userId", "kind", "createdAt");

-- AddForeignKey
ALTER TABLE "UserPreferences" ADD CONSTRAINT "UserPreferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
