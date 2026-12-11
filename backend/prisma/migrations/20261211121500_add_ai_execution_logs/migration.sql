-- CreateEnum
CREATE TYPE "AiExecutionStatus" AS ENUM ('COMPLETED', 'FAILED', 'FALLBACK');

-- CreateTable
CREATE TABLE "ai_execution_logs" (
  "id" TEXT NOT NULL,
  "supplierId" TEXT,
  "documentId" TEXT,
  "reviewActionId" TEXT,
  "actorId" TEXT,
  "operationType" TEXT NOT NULL,
  "modelProvider" TEXT,
  "modelName" TEXT,
  "modelConfig" JSONB,
  "promptId" TEXT,
  "promptVersion" TEXT,
  "embeddingModel" TEXT,
  "retrievedSources" JSONB,
  "status" "AiExecutionStatus" NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "reviewerCorrections" JSONB,
  "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ai_execution_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_execution_logs_supplierId_executedAt_idx"
  ON "ai_execution_logs"("supplierId", "executedAt");

-- CreateIndex
CREATE INDEX "ai_execution_logs_documentId_idx"
  ON "ai_execution_logs"("documentId");

-- CreateIndex
CREATE INDEX "ai_execution_logs_operationType_executedAt_idx"
  ON "ai_execution_logs"("operationType", "executedAt");

-- CreateIndex
CREATE INDEX "ai_execution_logs_status_idx"
  ON "ai_execution_logs"("status");
