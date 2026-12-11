import type { DetectedDocumentType } from '@prisma/client';
import type { ExtractedFieldResult, PageTextInput } from '../extraction/fieldExtractor';
import {
  executeVersionedPrompt,
  type PromptExecutionTrace,
  type PromptRegistry,
} from '../prompts';
import {
  mapLlmDocumentTypeToPrisma,
  mapValidatedLlmFieldsToDrafts,
  validateAndNormalizeLlmExtraction,
  type LlmDocumentExtractionRaw,
  type ValidatedLlmDocumentExtraction,
} from './documentExtractionSchema';
import type { LlmService } from './llmClient';
import type { LlmUsage } from './types';

export interface LlmDocumentExtractionInput {
  documentId: string;
  originalFilename: string;
  pages: PageTextInput[];
  registry?: PromptRegistry;
}

export interface LlmDocumentExtractionOutput {
  structured: ValidatedLlmDocumentExtraction;
  detectedDocumentType: DetectedDocumentType;
  fieldDrafts: ExtractedFieldResult[];
  promptTrace: PromptExecutionTrace;
  model: string;
  provider: string;
  attempts: number;
  usage?: LlmUsage;
}

/**
 * Transforms extracted document text into validated structured supplier information
 * using the active versioned `supplier_field_extraction` prompt from PromptRegistry.
 */
export async function extractDocumentWithLlm(
  llmService: LlmService,
  input: LlmDocumentExtractionInput,
): Promise<LlmDocumentExtractionOutput> {
  const { data, trace } = await executeVersionedPrompt<
    {
      documentId: string;
      originalFilename: string;
      pages: Array<{ pageNumber: number; normalizedText: string; isUnreadable: boolean }>;
    },
    LlmDocumentExtractionRaw
  >(
    llmService,
    'supplier_field_extraction',
    {
      documentId: input.documentId,
      originalFilename: input.originalFilename,
      pages: input.pages.map((p) => ({
        pageNumber: p.pageNumber,
        normalizedText: p.normalizedText,
        isUnreadable: p.isUnreadable,
      })),
    },
    { registry: input.registry },
  );

  const structured = validateAndNormalizeLlmExtraction(
    data,
    input.documentId,
    Math.max(input.pages.length, 1),
  );

  return {
    structured,
    detectedDocumentType: mapLlmDocumentTypeToPrisma(structured.documentType),
    fieldDrafts: mapValidatedLlmFieldsToDrafts(structured),
    promptTrace: trace,
    model: trace.model,
    provider: trace.provider,
    attempts: trace.attempts,
    usage: trace.usage,
  };
}
