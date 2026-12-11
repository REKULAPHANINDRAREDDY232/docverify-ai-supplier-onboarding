-- CreateEnum
CREATE TYPE "KnowledgeIngestionStatus" AS ENUM ('PENDING', 'INGESTING', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "reference_sources"
  ADD COLUMN "workspaceId" TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN "documentTypeCode" TEXT,
  ADD COLUMN "checklistItemId" TEXT,
  ADD COLUMN "isApproved" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "contentHash" TEXT,
  ADD COLUMN "ingestionStatus" "KnowledgeIngestionStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "ingestionError" TEXT,
  ADD COLUMN "chunkCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "ingestedAt" TIMESTAMP(3),
  ADD COLUMN "originalFilename" TEXT,
  ADD COLUMN "storedFilename" TEXT,
  ADD COLUMN "mimeType" TEXT;

-- CreateTable
CREATE TABLE "knowledge_chunks" (
  "id" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL DEFAULT 'default',
  "chunkIndex" INTEGER NOT NULL,
  "pageNumber" INTEGER NOT NULL DEFAULT 1,
  "content" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "metadata" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reference_sources_workspaceId_isApproved_isActive_idx"
  ON "reference_sources"("workspaceId", "isApproved", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_sourceId_chunkIndex_key"
  ON "knowledge_chunks"("sourceId", "chunkIndex");

-- CreateIndex
CREATE INDEX "knowledge_chunks_workspaceId_sourceId_idx"
  ON "knowledge_chunks"("workspaceId", "sourceId");

-- AddForeignKey
ALTER TABLE "knowledge_chunks"
  ADD CONSTRAINT "knowledge_chunks_sourceId_fkey"
  FOREIGN KEY ("sourceId") REFERENCES "reference_sources"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
