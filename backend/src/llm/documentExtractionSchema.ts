import { DetectedDocumentType, ExtractedFieldKey, ExtractedFieldStatus } from '@prisma/client';
import { z } from 'zod';
import {
  isValueUnreadable,
  normalizeCurrencyAmount,
  normalizeDateValue,
} from '../extraction/normalize';
import type { ExtractedFieldResult } from '../extraction/fieldExtractor';

export const llmDocumentTypeSchema = z.enum([
  'business_registration',
  'bank_confirmation',
  'insurance_certificate',
  'unknown',
]);

export const llmFieldStatusSchema = z.enum(['extracted', 'uncertain', 'missing', 'unreadable']);

export const llmFieldEvidenceSchema = z
  .object({
    documentId: z.string().optional(),
    page: z.number().int().positive().nullable().optional(),
    text: z.string().nullable().optional(),
  })
  .nullable()
  .optional();

export const llmExtractedFieldSchema = z.object({
  value: z.string().nullable(),
  status: llmFieldStatusSchema,
  evidence: llmFieldEvidenceSchema,
  reason: z.string().nullable().optional(),
});

export const llmDocumentExtractionSchema = z.object({
  documentType: llmDocumentTypeSchema,
  fields: z.object({
    companyName: llmExtractedFieldSchema.optional(),
    tradingName: llmExtractedFieldSchema.optional(),
    registrationNumber: llmExtractedFieldSchema.optional(),
    issueDate: llmExtractedFieldSchema.optional(),
    expiryDate: llmExtractedFieldSchema.optional(),
    bankAccountHolder: llmExtractedFieldSchema.optional(),
    insuranceCoverageAmount: llmExtractedFieldSchema.optional(),
  }),
});

export type LlmDocumentType = z.infer<typeof llmDocumentTypeSchema>;
export type LlmFieldStatus = z.infer<typeof llmFieldStatusSchema>;
export type LlmExtractedFieldRaw = z.infer<typeof llmExtractedFieldSchema>;
export type LlmDocumentExtractionRaw = z.infer<typeof llmDocumentExtractionSchema>;

export interface ValidatedLlmField {
  value: string | null;
  normalizedValue: string | null;
  status: LlmFieldStatus;
  evidence: {
    documentId: string;
    page: number | null;
    text: string | null;
  } | null;
  reason: string | null;
}

export interface ValidatedLlmDocumentExtraction {
  documentType: LlmDocumentType;
  isVerified: false;
  fields: {
    companyName: ValidatedLlmField;
    tradingName: ValidatedLlmField;
    registrationNumber: ValidatedLlmField;
    issueDate: ValidatedLlmField;
    expiryDate: ValidatedLlmField;
    bankAccountHolder: ValidatedLlmField;
    insuranceCoverageAmount: ValidatedLlmField;
  };
}

const REG_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\-/.\s]{2,38}[A-Za-z0-9]$/;

function validateSingleField(
  raw: LlmExtractedFieldRaw | undefined,
  fieldName: keyof ValidatedLlmDocumentExtraction['fields'],
  documentId: string,
  pageCount: number,
): ValidatedLlmField {
  if (!raw) {
    return {
      value: null,
      normalizedValue: null,
      status: 'missing',
      evidence: null,
      reason: null,
    };
  }

  let status: LlmFieldStatus = raw.status;
  const value: string | null = raw.value ? raw.value.trim() : null;
  let normalizedValue: string | null = value;
  let reason: string | null = raw.reason ? raw.reason.trim() : null;

  const rawPage = raw.evidence?.page ?? null;
  const rawText = raw.evidence?.text ? raw.evidence.text.trim().slice(0, 300) : null;
  let page: number | null = rawPage;

  // Never allow invented values for missing/unreadable
  if (status === 'missing' || status === 'unreadable') {
    return {
      value: null,
      normalizedValue: null,
      status,
      evidence:
        rawText || page
          ? { documentId, page: page && page >= 1 && page <= pageCount ? page : null, text: rawText }
          : null,
      reason,
    };
  }

  if (!value) {
    return {
      value: null,
      normalizedValue: null,
      status: 'missing',
      evidence: null,
      reason: 'Model returned empty value',
    };
  }

  if (isValueUnreadable(value)) {
    return {
      value: null,
      normalizedValue: null,
      status: 'unreadable',
      evidence: { documentId, page: page && page <= pageCount ? page : null, text: rawText },
      reason: 'Extracted value appears redacted or unreadable',
    };
  }

  // Validate page number range
  if (page !== null && (page < 1 || page > pageCount)) {
    page = null;
    if (status === 'extracted') {
      status = 'uncertain';
      reason = reason ?? `Cited page number is outside document page range (1-${pageCount})`;
    }
  }

  // Require supporting evidence for confirmed extracted values
  if (status === 'extracted' && (!rawText || page === null)) {
    status = 'uncertain';
    reason = reason ?? 'Missing page number or supporting text excerpt';
  }

  // Field-specific format validation
  if (fieldName === 'issueDate' || fieldName === 'expiryDate') {
    const isoDate = normalizeDateValue(value);
    if (!isoDate) {
      normalizedValue = null;
      status = 'uncertain';
      reason = reason ?? `Date value "${value}" is ambiguous or not in a valid date format`;
    } else {
      normalizedValue = isoDate;
    }
  } else if (fieldName === 'registrationNumber') {
    if (!REG_NUMBER_PATTERN.test(value) || !/\d/.test(value)) {
      status = 'uncertain';
      reason = reason ?? `Registration number "${value}" does not match expected format`;
    }
  } else if (fieldName === 'insuranceCoverageAmount') {
    const normalizedAmount = normalizeCurrencyAmount(value);
    if (!normalizedAmount) {
      normalizedValue = null;
      status = 'uncertain';
      reason = reason ?? `Insurance coverage amount "${value}" could not be parsed cleanly`;
    } else {
      normalizedValue = normalizedAmount;
    }
  }

  return {
    value,
    normalizedValue,
    status,
    evidence: {
      documentId,
      page,
      text: rawText,
    },
    reason,
  };
}

/**
 * Post-validates and normalizes raw LLM output, enforcing format rules,
 * page bounds, evidence presence, and marking all LLM outputs as unverified.
 */
export function validateAndNormalizeLlmExtraction(
  raw: LlmDocumentExtractionRaw,
  documentId: string,
  pageCount: number,
): ValidatedLlmDocumentExtraction {
  return {
    documentType: raw.documentType,
    isVerified: false,
    fields: {
      companyName: validateSingleField(raw.fields.companyName, 'companyName', documentId, pageCount),
      tradingName: validateSingleField(raw.fields.tradingName, 'tradingName', documentId, pageCount),
      registrationNumber: validateSingleField(
        raw.fields.registrationNumber,
        'registrationNumber',
        documentId,
        pageCount,
      ),
      issueDate: validateSingleField(raw.fields.issueDate, 'issueDate', documentId, pageCount),
      expiryDate: validateSingleField(raw.fields.expiryDate, 'expiryDate', documentId, pageCount),
      bankAccountHolder: validateSingleField(
        raw.fields.bankAccountHolder,
        'bankAccountHolder',
        documentId,
        pageCount,
      ),
      insuranceCoverageAmount: validateSingleField(
        raw.fields.insuranceCoverageAmount,
        'insuranceCoverageAmount',
        documentId,
        pageCount,
      ),
    },
  };
}

export function mapLlmDocumentTypeToPrisma(docType: LlmDocumentType): DetectedDocumentType {
  switch (docType) {
    case 'business_registration':
      return DetectedDocumentType.BUSINESS_REGISTRATION;
    case 'bank_confirmation':
      return DetectedDocumentType.BANK_CONFIRMATION;
    case 'insurance_certificate':
      return DetectedDocumentType.INSURANCE_CERTIFICATE;
    default:
      return DetectedDocumentType.UNKNOWN;
  }
}

export function mapLlmStatusToPrisma(status: LlmFieldStatus): ExtractedFieldStatus {
  switch (status) {
    case 'extracted':
      return ExtractedFieldStatus.EXTRACTED;
    case 'uncertain':
      return ExtractedFieldStatus.AMBIGUOUS;
    case 'unreadable':
      return ExtractedFieldStatus.UNREADABLE;
    default:
      return ExtractedFieldStatus.MISSING;
  }
}

export function mapValidatedLlmFieldsToDrafts(
  validated: ValidatedLlmDocumentExtraction,
): ExtractedFieldResult[] {
  const entries: Array<[ExtractedFieldKey, ValidatedLlmField]> = [
    [ExtractedFieldKey.LEGAL_COMPANY_NAME, validated.fields.companyName],
    [ExtractedFieldKey.TRADING_NAME, validated.fields.tradingName],
    [ExtractedFieldKey.REGISTRATION_NUMBER, validated.fields.registrationNumber],
    [ExtractedFieldKey.ISSUE_DATE, validated.fields.issueDate],
    [ExtractedFieldKey.EXPIRY_DATE, validated.fields.expiryDate],
    [ExtractedFieldKey.BANK_ACCOUNT_HOLDER, validated.fields.bankAccountHolder],
    [ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT, validated.fields.insuranceCoverageAmount],
  ];

  return entries.map(([fieldKey, field]) => ({
    fieldKey,
    status: mapLlmStatusToPrisma(field.status),
    value: field.value,
    normalizedValue: field.normalizedValue,
    pageNumber: field.evidence?.page ?? null,
    evidenceExcerpt: field.evidence?.text ?? null,
    ambiguityReason: field.reason,
    candidates: null,
  }));
}
