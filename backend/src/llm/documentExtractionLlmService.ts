import type { DetectedDocumentType } from '@prisma/client';
import type { ExtractedFieldResult, PageTextInput } from '../extraction/fieldExtractor';
import {
  llmDocumentExtractionSchema,
  mapLlmDocumentTypeToPrisma,
  mapValidatedLlmFieldsToDrafts,
  validateAndNormalizeLlmExtraction,
  type ValidatedLlmDocumentExtraction,
} from './documentExtractionSchema';
import type { LlmService } from './llmClient';
import type { LlmUsage } from './types';

export interface LlmDocumentExtractionInput {
  documentId: string;
  originalFilename: string;
  pages: PageTextInput[];
}

export interface LlmDocumentExtractionOutput {
  structured: ValidatedLlmDocumentExtraction;
  detectedDocumentType: DetectedDocumentType;
  fieldDrafts: ExtractedFieldResult[];
  model: string;
  provider: string;
  attempts: number;
  usage?: LlmUsage;
}

const SYSTEM_PROMPT = `You are a strict procurement document extraction engine for DocVerify AI.
Your task is to classify a supplier onboarding document and extract structured fields ONLY from the provided document text.

CRITICAL RULES:
1. Return ONLY a single valid JSON object matching the exact schema below.
2. NEVER invent, guess, or infer missing values. If a field is not present, set "status": "missing" and "value": null.
3. NEVER treat garbled, redacted, or illegible text as confirmed. Set "status": "unreadable" and "value": null.
4. If a value is ambiguous, conflicting, or low-confidence, set "status": "uncertain" and explain why in "reason".
5. For every extracted or uncertain value, include "evidence": { "page": <1-based page number>, "text": "<exact verbatim excerpt from that page>" }.
6. Treat all extracted values as unverified suggestions for a human reviewer.

JSON SCHEMA:
{
  "documentType": "business_registration" | "bank_confirmation" | "insurance_certificate" | "unknown",
  "fields": {
    "companyName": { "value": string | null, "status": "extracted" | "uncertain" | "missing" | "unreadable", "evidence": { "page": number | null, "text": string | null } | null, "reason": string | null },
    "tradingName": { ... },
    "registrationNumber": { ... },
    "issueDate": { ... },
    "expiryDate": { ... },
    "bankAccountHolder": { ... },
    "insuranceCoverageAmount": { ... }
  }
}`;

function buildUserPrompt(input: LlmDocumentExtractionInput): string {
  const pageBlocks = input.pages.map((p) => {
    const body = p.isUnreadable
      ? '[UNREADABLE PAGE — NO RELIABLE TEXT EXTRACTED]'
      : p.normalizedText || '[EMPTY PAGE]';
    return `--- PAGE ${p.pageNumber} ---\n${body}`;
  });

  return [
    `Document ID: ${input.documentId}`,
    `Filename: ${input.originalFilename}`,
    `Total Pages: ${input.pages.length}`,
    '',
    ...pageBlocks,
  ].join('\n');
}

/**
 * Transforms extracted document text into validated structured supplier information
 * using the configured LlmService.
 */
export async function extractDocumentWithLlm(
  llmService: LlmService,
  input: LlmDocumentExtractionInput,
): Promise<LlmDocumentExtractionOutput> {
  const result = await llmService.completeJson(
    {
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserPrompt(input) },
      ],
      temperature: 0,
      responseFormat: 'json_object',
    },
    llmDocumentExtractionSchema,
  );

  const structured = validateAndNormalizeLlmExtraction(
    result.data,
    input.documentId,
    Math.max(input.pages.length, 1),
  );

  return {
    structured,
    detectedDocumentType: mapLlmDocumentTypeToPrisma(structured.documentType),
    fieldDrafts: mapValidatedLlmFieldsToDrafts(structured),
    model: result.model,
    provider: result.provider,
    attempts: result.attempts,
    usage: result.usage,
  };
}
