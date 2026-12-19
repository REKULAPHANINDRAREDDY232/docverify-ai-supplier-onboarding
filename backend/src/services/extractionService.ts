import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import {
  AiExecutionStatus,
  DocumentStatus,
  ExtractedFieldKey,
  ExtractedFieldStatus,
  ExtractionStatus,
  Prisma,
} from '@prisma/client';
import { identifyDocumentType } from '../extraction/classifier';
import { parseDocumentBuffer } from '../extraction/documentParser';
import { extractFieldsFromPages } from '../extraction/fieldExtractor';
import type { OcrProvider } from '../extraction/ocrProvider';
import { extractDocumentWithLlm } from '../llm/documentExtractionLlmService';
import { createDefaultLlmService, type LlmService } from '../llm/llmClient';
import { LlmError } from '../llm/types';
import { writeAuditLog } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { resolveStoredFile } from '../lib/storage';
import { AppError } from '../middleware/errorHandler';
import type { AuthUser } from '../types/auth';
import { assertCanReview, getSupplierForAccess } from './accessControl';
import { recordAiExecution } from './aiAuditService';

export interface ExtractOptions {
  ocrProvider?: OcrProvider;
  ocrEnabled?: boolean;
  llmService?: LlmService | null;
  force?: boolean;
}

const extractionInclude = {
  document: {
    include: { documentType: true },
  },
  pages: {
    orderBy: { pageNumber: 'asc' as const },
  },
  fields: {
    orderBy: { fieldKey: 'asc' as const },
  },
  triggeredBy: {
    select: { id: true, name: true, email: true },
  },
} as const;

export function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Extracts and preprocesses a single SupplierDocument version.
 *
 * Idempotent: if the exact document version (documentId + SHA-256 contentHash)
 * already has a COMPLETED extraction and `force` is not set, returns the stored
 * extraction without re-processing or creating duplicate rows.
 */
export async function extractDocumentById(
  user: AuthUser,
  documentId: string,
  options: ExtractOptions = {},
) {
  assertCanReview(user);

  const document = await prisma.supplierDocument.findUnique({
    where: { id: documentId },
    include: {
      supplier: true,
      documentType: true,
    },
  });

  if (!document) {
    throw new AppError(404, 'Document not found');
  }

  const absolutePath = resolveStoredFile(document.storedFilename);
  let fileBuffer: Buffer;
  try {
    fileBuffer = await fs.readFile(absolutePath);
  } catch {
    throw new AppError(404, 'Stored document file is unavailable on disk');
  }

  const contentHash = sha256Hex(fileBuffer);

  const existing = await prisma.documentExtraction.findUnique({
    where: { documentId: document.id },
    include: extractionInclude,
  });

  if (existing) {
    if (existing.status === ExtractionStatus.PROCESSING) {
      throw new AppError(409, 'Document extraction is already in progress');
    }

    if (
      existing.status === ExtractionStatus.COMPLETED &&
      existing.contentHash === contentHash &&
      !options.force
    ) {
      return {
        extraction: existing,
        alreadyProcessed: true,
      };
    }
  }

  // Acquire processing slot atomically per document version
  const extractionRecord = await prisma.documentExtraction.upsert({
    where: { documentId: document.id },
    create: {
      supplierId: document.supplierId,
      documentId: document.id,
      contentHash,
      status: ExtractionStatus.PROCESSING,
      triggeredById: user.id,
      errorMessage: null,
    },
    update: {
      contentHash,
      status: ExtractionStatus.PROCESSING,
      triggeredById: user.id,
      errorMessage: null,
    },
  });

  const startedAt = Date.now();

  try {
    const parsed = await parseDocumentBuffer(fileBuffer, document.mimeType, {
      ocrProvider: options.ocrProvider,
      ocrEnabled: options.ocrEnabled,
    });

    const classification = identifyDocumentType(parsed.normalizedText);
    let detectedDocumentType = classification.detectedType;
    let extractedFields = extractFieldsFromPages(parsed.pages, classification.detectedType);
    const warnings = [...parsed.warnings];

    const llmService =
      options.llmService !== undefined ? options.llmService : createDefaultLlmService();
    let llmMetadata: Prisma.InputJsonValue | null = null;

    const hasReadablePage = parsed.pages.some((p) => !p.isUnreadable && p.normalizedText.length > 0);
    if (llmService && hasReadablePage) {
      try {
        const llmResult = await extractDocumentWithLlm(llmService, {
          documentId: document.id,
          originalFilename: document.originalFilename,
          pages: parsed.pages,
        });
        detectedDocumentType = llmResult.detectedDocumentType;
        extractedFields = llmResult.fieldDrafts;
        llmMetadata = {
          used: true,
          provider: llmResult.provider,
          model: llmResult.model,
          attempts: llmResult.attempts,
          promptId: llmResult.promptTrace.promptId,
          promptVersion: llmResult.promptTrace.promptVersion,
          modelConfig: llmResult.promptTrace.modelConfig as unknown as Prisma.InputJsonValue,
          injectionSignalsDetected: llmResult.promptTrace.injectionSignalsDetected,
          executedAt: llmResult.promptTrace.executedAt,
          isVerified: false,
          usage: (llmResult.usage ?? null) as Prisma.InputJsonValue,
        };
      } catch (llmErr) {
        const safeReason =
          llmErr instanceof LlmError
            ? `${llmErr.code}: ${llmErr.message}`
            : 'LLM extraction unavailable';
        warnings.push(
          `LLM structured extraction failed (${safeReason}); fell back to deterministic rule-based extraction.`,
        );
        llmMetadata = {
          used: false,
          fallback: true,
          errorCode: llmErr instanceof LlmError ? llmErr.code : 'PROVIDER_ERROR',
        };
      }
    }

    if (classification.isAmbiguous && !llmMetadata) {
      warnings.push('Document type classification was ambiguous between multiple onboarding types.');
    } else if (
      detectedDocumentType !== 'UNKNOWN' &&
      detectedDocumentType !== document.documentType.code
    ) {
      warnings.push(
        `Detected document type (${detectedDocumentType}) differs from uploaded type (${document.documentType.code}).`,
      );
    }

    const metadata: Prisma.InputJsonValue = {
      originalFilename: document.originalFilename,
      mimeType: document.mimeType,
      fileSize: document.fileSize,
      uploadedDocumentTypeCode: document.documentType.code,
      matchedTypeSignals: classification.matchedSignals,
      typeClassificationAmbiguous: classification.isAmbiguous,
      ocrUsed: parsed.ocrUsed,
      pdfInfo: (parsed.pdfInfo ?? null) as Prisma.InputJsonValue,
      llm: llmMetadata,
      isVerified: false,
    };

    const completed = await prisma.$transaction(async (tx) => {
      await tx.documentPage.deleteMany({ where: { extractionId: extractionRecord.id } });
      await tx.extractedField.deleteMany({ where: { extractionId: extractionRecord.id } });

      if (parsed.pages.length > 0) {
        await tx.documentPage.createMany({
          data: parsed.pages.map((page) => ({
            extractionId: extractionRecord.id,
            pageNumber: page.pageNumber,
            rawText: page.rawText,
            normalizedText: page.normalizedText,
            extractionMethod: page.extractionMethod,
            ocrConfidence: page.ocrConfidence,
            isUnreadable: page.isUnreadable,
          })),
        });
      }

      if (extractedFields.length > 0) {
        await tx.extractedField.createMany({
          data: extractedFields.map((field) => ({
            extractionId: extractionRecord.id,
            supplierId: document.supplierId,
            documentId: document.id,
            fieldKey: field.fieldKey,
            status: field.status,
            value: field.value,
            normalizedValue: field.normalizedValue,
            pageNumber: field.pageNumber,
            evidenceExcerpt: field.evidenceExcerpt,
            ambiguityReason: field.ambiguityReason,
            candidates: field.candidates
              ? (field.candidates as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          })),
        });
      }

      return tx.documentExtraction.update({
        where: { id: extractionRecord.id },
        data: {
          status: ExtractionStatus.COMPLETED,
          extractionMethod: parsed.extractionMethod,
          detectedDocumentType,
          pageCount: parsed.pageCount,
          rawText: parsed.rawText,
          normalizedText: parsed.normalizedText,
          metadata,
          warnings: warnings as Prisma.InputJsonValue,
          errorMessage: null,
          extractedAt: new Date(),
        },
        include: extractionInclude,
      });
    });

    await writeAuditLog({
      actorId: user.id,
      action: 'DOCUMENT_EXTRACTION_COMPLETED',
      entityType: 'SupplierDocument',
      entityId: document.id,
      metadata: {
        supplierId: document.supplierId,
        extractionId: completed.id,
        contentHash,
        extractionMethod: completed.extractionMethod,
        detectedDocumentType: completed.detectedDocumentType,
        pageCount: completed.pageCount,
        extractedFieldCount: completed.fields.filter(
          (f) => f.status === ExtractedFieldStatus.EXTRACTED,
        ).length,
      },
    });

    const llmMeta =
      llmMetadata && typeof llmMetadata === 'object' && !Array.isArray(llmMetadata)
        ? (llmMetadata as Record<string, unknown>)
        : null;
    await recordAiExecution({
      supplierId: document.supplierId,
      documentId: document.id,
      actorId: user.id,
      operationType: 'supplier_field_extraction',
      modelProvider: typeof llmMeta?.provider === 'string' ? llmMeta.provider : 'deterministic',
      modelName: typeof llmMeta?.model === 'string' ? llmMeta.model : 'rule_based',
      modelConfig:
        llmMeta?.modelConfig && typeof llmMeta.modelConfig === 'object'
          ? (llmMeta.modelConfig as Record<string, unknown>)
          : { llmEnabled: Boolean(llmService) },
      promptId: typeof llmMeta?.promptId === 'string' ? llmMeta.promptId : null,
      promptVersion: typeof llmMeta?.promptVersion === 'string' ? llmMeta.promptVersion : null,
      retrievedSources: completed.fields
        .filter((field) => field.evidenceExcerpt)
        .map((field) => ({
          sourceId: document.id,
          title: document.originalFilename,
          pageNumber: field.pageNumber,
        })),
      status:
        llmMeta?.fallback === true ? AiExecutionStatus.FALLBACK : AiExecutionStatus.COMPLETED,
      durationMs: Date.now() - startedAt,
      errorCode: typeof llmMeta?.errorCode === 'string' ? llmMeta.errorCode : null,
    });

    return {
      extraction: completed,
      alreadyProcessed: false,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Document extraction failed';

    await prisma.documentExtraction.update({
      where: { id: extractionRecord.id },
      data: {
        status: ExtractionStatus.FAILED,
        errorMessage: message,
      },
    });

    await writeAuditLog({
      actorId: user.id,
      action: 'DOCUMENT_EXTRACTION_FAILED',
      entityType: 'SupplierDocument',
      entityId: document.id,
      metadata: {
        supplierId: document.supplierId,
        extractionId: extractionRecord.id,
        error: message,
      },
    });

    await recordAiExecution({
      supplierId: document.supplierId,
      documentId: document.id,
      actorId: user.id,
      operationType: 'supplier_field_extraction',
      modelProvider: 'deterministic',
      modelName: 'rule_based',
      status: AiExecutionStatus.FAILED,
      durationMs: Date.now() - startedAt,
      errorCode: 'EXTRACTION_FAILED',
      errorMessage: message,
    });

    throw error;
  }
}

/**
 * Runs extraction across all ACTIVE documents for a supplier.
 * Already-extracted document versions are skipped idempotently.
 */
export async function extractSupplierDocuments(
  user: AuthUser,
  supplierId: string,
  options: ExtractOptions = {},
) {
  assertCanReview(user);
  await getSupplierForAccess(supplierId);

  const activeDocuments = await prisma.supplierDocument.findMany({
    where: {
      supplierId,
      status: DocumentStatus.ACTIVE,
    },
    orderBy: { uploadedAt: 'desc' },
  });

  const results = [];
  let processedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const doc of activeDocuments) {
    try {
      const outcome = await extractDocumentById(user, doc.id, options);
      if (outcome.alreadyProcessed) {
        skippedCount += 1;
      } else {
        processedCount += 1;
      }
      results.push({
        documentId: doc.id,
        alreadyProcessed: outcome.alreadyProcessed,
        extraction: outcome.extraction,
      });
    } catch (error) {
      failedCount += 1;
      results.push({
        documentId: doc.id,
        alreadyProcessed: false,
        error: error instanceof Error ? error.message : 'Extraction failed',
      });
    }
  }

  return {
    supplierId,
    totalActiveDocuments: activeDocuments.length,
    processedCount,
    skippedCount,
    failedCount,
    results,
  };
}

export interface ProfileComparisonRow {
  fieldKey: ExtractedFieldKey;
  label: string;
  profileValue: string | null;
  status: ExtractedFieldStatus;
  extractedValue: string | null;
  normalizedValue: string | null;
  matchesProfile: boolean | null;
  sources: Array<{
    documentId: string;
    originalFilename: string;
    documentTypeCode: string;
    pageNumber: number | null;
    status: ExtractedFieldStatus;
    value: string | null;
    normalizedValue: string | null;
    evidenceExcerpt: string | null;
    ambiguityReason: string | null;
  }>;
}

const FIELD_LABELS: Record<ExtractedFieldKey, string> = {
  LEGAL_COMPANY_NAME: 'Legal company name',
  TRADING_NAME: 'Trading name',
  REGISTRATION_NUMBER: 'Registration number',
  ISSUE_DATE: 'Document issue date',
  EXPIRY_DATE: 'Expiry / validity date',
  BANK_ACCOUNT_HOLDER: 'Bank account holder',
  INSURANCE_COVERAGE_AMOUNT: 'Insurance coverage amount',
};

function compareValues(a: string | null, b: string | null): boolean | null {
  if (!a || !b) return null;
  return a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Returns all extractions for a supplier (active + historical replaced versions)
 * along with a consolidated profile-vs-extracted comparison with document & page citations.
 */
export async function getSupplierExtractions(user: AuthUser, supplierId: string) {
  assertCanReview(user);
  const supplier = await getSupplierForAccess(supplierId);

  const extractions = await prisma.documentExtraction.findMany({
    where: { supplierId },
    include: extractionInclude,
    orderBy: { createdAt: 'desc' },
  });

  const activeExtractions = extractions.filter(
    (ex) => ex.document.status === DocumentStatus.ACTIVE && ex.status === ExtractionStatus.COMPLETED,
  );

  const profileValueByKey: Partial<Record<ExtractedFieldKey, string | null>> = {
    LEGAL_COMPANY_NAME: supplier.legalName,
    TRADING_NAME: supplier.tradingName,
    REGISTRATION_NUMBER: supplier.registrationNumber,
  };

  const fieldKeys = Object.values(ExtractedFieldKey);
  const comparison: ProfileComparisonRow[] = fieldKeys.map((fieldKey) => {
    const profileValue = profileValueByKey[fieldKey] ?? null;
    const sources = activeExtractions
      .flatMap((ex) =>
        ex.fields
          .filter((f) => f.fieldKey === fieldKey && f.status !== ExtractedFieldStatus.MISSING)
          .map((f) => ({
            documentId: ex.document.id,
            originalFilename: ex.document.originalFilename,
            documentTypeCode: ex.document.documentType.code,
            pageNumber: f.pageNumber,
            status: f.status,
            value: f.value,
            normalizedValue: f.normalizedValue,
            evidenceExcerpt: f.evidenceExcerpt,
            ambiguityReason: f.ambiguityReason,
          })),
      );

    const extractedSources = sources.filter((s) => s.status === ExtractedFieldStatus.EXTRACTED && s.value);
    const ambiguousSources = sources.filter((s) => s.status === ExtractedFieldStatus.AMBIGUOUS);
    const unreadableSources = sources.filter((s) => s.status === ExtractedFieldStatus.UNREADABLE);

    let status: ExtractedFieldStatus = ExtractedFieldStatus.MISSING;
    let extractedValue: string | null = null;
    let normalizedValue: string | null = null;

    if (ambiguousSources.length > 0) {
      status = ExtractedFieldStatus.AMBIGUOUS;
    } else if (extractedSources.length > 0) {
      const uniqueValues = new Set(
        extractedSources.map((s) => (s.normalizedValue ?? s.value ?? '').trim().toLowerCase()),
      );
      if (uniqueValues.size > 1 && fieldKey !== ExtractedFieldKey.ISSUE_DATE && fieldKey !== ExtractedFieldKey.EXPIRY_DATE) {
        status = ExtractedFieldStatus.AMBIGUOUS;
      } else {
        status = ExtractedFieldStatus.EXTRACTED;
        extractedValue = extractedSources[0].value;
        normalizedValue = extractedSources[0].normalizedValue;
      }
    } else if (unreadableSources.length > 0) {
      status = ExtractedFieldStatus.UNREADABLE;
    }

    return {
      fieldKey,
      label: FIELD_LABELS[fieldKey],
      profileValue,
      status,
      extractedValue,
      normalizedValue,
      matchesProfile:
        status === ExtractedFieldStatus.EXTRACTED
          ? compareValues(profileValue, extractedValue)
          : null,
      sources,
    };
  });

  return {
    supplierId,
    extractions,
    comparison,
  };
}
