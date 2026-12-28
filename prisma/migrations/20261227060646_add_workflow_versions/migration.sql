/*
  Warnings:

  - A unique constraint covering the columns `[publishedVersionId]` on the table `apps` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "apps" ADD COLUMN     "publishedVersionId" TEXT;

-- CreateTable
CREATE TABLE "workflow_versions" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "graphJson" JSONB NOT NULL,
    "publishedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_versions_appId_createdAt_idx" ON "workflow_versions"("appId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_versions_appId_version_key" ON "workflow_versions"("appId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "apps_publishedVersionId_key" ON "apps"("publishedVersionId");

-- AddForeignKey
ALTER TABLE "apps" ADD CONSTRAINT "apps_publishedVersionId_fkey" FOREIGN KEY ("publishedVersionId") REFERENCES "workflow_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_appId_fkey" FOREIGN KEY ("appId") REFERENCES "apps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_publishedBy_fkey" FOREIGN KEY ("publishedBy") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
