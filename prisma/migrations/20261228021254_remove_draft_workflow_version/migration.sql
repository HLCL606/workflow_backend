/*
  Warnings:

  - You are about to drop the column `workflowVersionId` on the `workflow_drafts` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "workflow_drafts" DROP COLUMN "workflowVersionId";
