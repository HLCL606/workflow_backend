-- AlterTable
ALTER TABLE "workflow_runs" ADD COLUMN     "workflowVersionId" TEXT;

-- CreateIndex
CREATE INDEX "workflow_runs_workflowVersionId_idx" ON "workflow_runs"("workflowVersionId");

-- AddForeignKey
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_workflowVersionId_fkey" FOREIGN KEY ("workflowVersionId") REFERENCES "workflow_versions"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
