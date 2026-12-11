-- CreateEnum
CREATE TYPE "ExtractionStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ExtractionMethod" AS ENUM ('PDF_TEXT', 'OCR', 'HYBRID');

-- CreateEnum
CREATE TYPE "DetectedDocumentType" AS ENUM ('BUSINESS_REGISTRATION', 'BANK_CONFIRMATION', 'INSURANCE_CERTIFICATE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ExtractedFieldKey" AS ENUM ('LEGAL_COMPANY_NAME', 'TRADING_NAME', 'REGISTRATION_NUMBER', 'ISSUE_DATE', 'EXPIRY_DATE', 'BANK_ACCOUNT_HOLDER', 'INSURANCE_COVERAGE_AMOUNT');

-- CreateEnum
CREATE TYPE "ExtractedFieldStatus" AS ENUM ('EXTRACTED', 'MISSING', 'UNREADABLE', 'AMBIGUOUS');

-- CreateTable
CREATE TABLE "document_extractions" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" "ExtractionStatus" NOT NULL DEFAULT 'PENDING',
    "extractionMethod" "ExtractionMethod",
    "detectedDocumentType" "DetectedDocumentType" NOT NULL DEFAULT 'UNKNOWN',
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "rawText" TEXT NOT NULL DEFAULT '',
    "normalizedText" TEXT NOT NULL DEFAULT '',
    "metadata" JSONB,
    "warnings" JSONB,
    "errorMessage" TEXT,
    "triggeredById" TEXT,
    "extractedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_pages" (
    "id" TEXT NOT NULL,
    "extractionId" TEXT NOT NULL,
    "pageNumber" INTEGER NOT NULL,
    "rawText" TEXT NOT NULL,
    "normalizedText" TEXT NOT NULL,
    "extractionMethod" "ExtractionMethod" NOT NULL,
    "ocrConfidence" DOUBLE PRECISION,
    "isUnreadable" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "extracted_fields" (
    "id" TEXT NOT NULL,
    "extractionId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "fieldKey" "ExtractedFieldKey" NOT NULL,
    "status" "ExtractedFieldStatus" NOT NULL,
    "value" TEXT,
    "normalizedValue" TEXT,
    "pageNumber" INTEGER,
    "evidenceExcerpt" TEXT,
    "ambiguityReason" TEXT,
    "candidates" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extracted_fields_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_extractions_documentId_key" ON "document_extractions"("documentId");

-- CreateIndex
CREATE INDEX "document_extractions_supplierId_status_idx" ON "document_extractions"("supplierId", "status");

-- CreateIndex
CREATE INDEX "document_extractions_contentHash_idx" ON "document_extractions"("contentHash");

-- CreateIndex
CREATE INDEX "document_extractions_detectedDocumentType_idx" ON "document_extractions"("detectedDocumentType");

-- CreateIndex
CREATE UNIQUE INDEX "document_pages_extractionId_pageNumber_key" ON "document_pages"("extractionId", "pageNumber");

-- CreateIndex
CREATE INDEX "extracted_fields_supplierId_fieldKey_idx" ON "extracted_fields"("supplierId", "fieldKey");

-- CreateIndex
CREATE INDEX "extracted_fields_documentId_idx" ON "extracted_fields"("documentId");

-- CreateIndex
CREATE INDEX "extracted_fields_status_idx" ON "extracted_fields"("status");

-- CreateIndex
CREATE UNIQUE INDEX "extracted_fields_extractionId_fieldKey_key" ON "extracted_fields"("extractionId", "fieldKey");

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "supplier_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_extractionId_fkey" FOREIGN KEY ("extractionId") REFERENCES "document_extractions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_fields" ADD CONSTRAINT "extracted_fields_extractionId_fkey" FOREIGN KEY ("extractionId") REFERENCES "document_extractions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_fields" ADD CONSTRAINT "extracted_fields_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extracted_fields" ADD CONSTRAINT "extracted_fields_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "supplier_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
