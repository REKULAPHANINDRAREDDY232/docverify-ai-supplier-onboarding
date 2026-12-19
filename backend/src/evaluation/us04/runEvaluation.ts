import fs from 'node:fs/promises';
import { DetectedDocumentType, ExtractedFieldStatus } from '@prisma/client';
import { identifyDocumentType } from '../../extraction/classifier';
import { parseDocumentBuffer } from '../../extraction/documentParser';
import { extractFieldsFromPages } from '../../extraction/fieldExtractor';
import type { OcrProvider } from '../../extraction/ocrProvider';
import { evaluateField } from './compare';
import { US04_FIELD_KEYS, isUs04FieldStatus, type Us04FieldStatus } from './fields';
import { loadUs04Dataset } from './loadDataset';
import { US04_METRIC_DEFINITIONS, calculateUs04Metrics } from './metrics';
import type {
  ClassificationEvaluation,
  DocumentEvaluation,
  FieldEvaluation,
  PredictedField,
  Us04EvaluationResult,
} from './types';

export interface RunUs04EvaluationOptions {
  datasetRoot: string;
  ocrEnabled?: boolean;
  ocrProvider?: OcrProvider;
  verifyHashes?: boolean;
  llmProviderLabel?: string;
}

export async function runUs04Evaluation(
  options: RunUs04EvaluationOptions,
): Promise<Us04EvaluationResult> {
  const verifyHashes = options.verifyHashes !== false;
  const dataset = await loadUs04Dataset(options.datasetRoot, { verifyHashes });
  const documents: DocumentEvaluation[] = [];

  for (const document of dataset.documents) {
    documents.push(await evaluateDocument(document, options));
  }

  const classifications = documents.map((document) => document.classification);
  const fields = documents.flatMap((document) => document.fields);
  const metrics = calculateUs04Metrics(classifications, fields);

  return {
    metadata: {
      story: 'US-04',
      generatedAt: new Date().toISOString(),
      datasetRoot: dataset.datasetRoot,
      datasetVersion: dataset.datasetVersion,
      seed: dataset.seed,
      referenceDate: dataset.referenceDate,
      pipeline: {
        parser: 'parseDocumentBuffer',
        classifier: 'identifyDocumentType',
        extractor: 'extractFieldsFromPages',
        llmProvider: options.llmProviderLabel ?? 'disabled',
        ocrEnabled: options.ocrEnabled ?? true,
        ocrProvider: options.ocrProvider ? 'custom' : 'tesseract.js',
      },
      documentCount: documents.length,
      fieldEvaluationCount: fields.length,
      hashVerification: verifyHashes ? 'passed' : 'skipped',
      disclaimer:
        'Results compare live system output with synthetic ground-truth labels. They are not hardcoded and do not claim document authenticity or fraud detection.',
    },
    metrics,
    documents,
    definitions: US04_METRIC_DEFINITIONS,
  };
}

async function evaluateDocument(
  document: Awaited<ReturnType<typeof loadUs04Dataset>>['documents'][number],
  options: RunUs04EvaluationOptions,
): Promise<DocumentEvaluation> {
  const buffer = await fs.readFile(document.absoluteInputPath);

  try {
    const parsed = await parseDocumentBuffer(buffer, document.mimeType, {
      ocrProvider: options.ocrProvider,
      ocrEnabled: options.ocrEnabled,
    });
    const classification = identifyDocumentType(parsed.normalizedText);
    const extracted = extractFieldsFromPages(parsed.pages, classification.detectedType);
    const predictedByKey = new Map(
      extracted.map((field) => [field.fieldKey, toPredictedField(field)]),
    );

    const classificationResult: ClassificationEvaluation = {
      scenarioId: document.scenarioId,
      category: document.category,
      documentId: document.documentId,
      filename: document.filename,
      mimeType: document.mimeType,
      expectedClassification: document.expectedClassification,
      predictedClassification: classification.detectedType,
      isAmbiguous: classification.isAmbiguous,
      matchedSignals: classification.matchedSignals,
      correct: classification.detectedType === document.expectedClassification,
      parseWarnings: parsed.warnings,
      error: null,
      ocrUsed: parsed.ocrUsed,
      extractionMethod: parsed.extractionMethod,
    };

    return {
      classification: classificationResult,
      fields: evaluateAllFields(document, predictedByKey),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Document evaluation failed';
    const unreadableFields = new Map(
      US04_FIELD_KEYS.map((fieldKey) => [
        fieldKey,
        {
          status: 'UNREADABLE' as const,
          value: null,
          normalizedValue: null,
          pageNumber: null,
          evidenceExcerpt: null,
          ambiguityReason: message,
          candidates: null,
        },
      ]),
    );

    return {
      classification: {
        scenarioId: document.scenarioId,
        category: document.category,
        documentId: document.documentId,
        filename: document.filename,
        mimeType: document.mimeType,
        expectedClassification: document.expectedClassification,
        predictedClassification: DetectedDocumentType.UNKNOWN,
        isAmbiguous: false,
        matchedSignals: [],
        correct: false,
        parseWarnings: [],
        error: message,
        ocrUsed: false,
        extractionMethod: null,
      },
      fields: evaluateAllFields(document, unreadableFields),
    };
  }
}

function evaluateAllFields(
  document: Awaited<ReturnType<typeof loadUs04Dataset>>['documents'][number],
  predictedByKey: Map<string, PredictedField>,
): FieldEvaluation[] {
  return US04_FIELD_KEYS.map((fieldKey) => {
    const predicted = predictedByKey.get(fieldKey) ?? missingPrediction();
    return evaluateField(
      {
        scenarioId: document.scenarioId,
        category: document.category,
        documentId: document.documentId,
        filename: document.filename,
        fieldKey,
      },
      document.expectedExtractedFields[fieldKey],
      predicted,
    );
  });
}

function toPredictedField(field: {
  fieldKey: string;
  status: ExtractedFieldStatus | string;
  value: string | null;
  normalizedValue: string | null;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  ambiguityReason: string | null;
  candidates: Array<{ value: string }> | null;
}): PredictedField {
  const status = String(field.status);
  return {
    status: isUs04FieldStatus(status) ? status : 'UNREADABLE',
    value: field.value,
    normalizedValue: field.normalizedValue,
    pageNumber: field.pageNumber,
    evidenceExcerpt: field.evidenceExcerpt,
    ambiguityReason: field.ambiguityReason,
    candidates: field.candidates?.map((candidate) => candidate.value) ?? null,
  };
}

function missingPrediction(): PredictedField {
  return {
    status: 'MISSING' satisfies Us04FieldStatus,
    value: null,
    normalizedValue: null,
    pageNumber: null,
    evidenceExcerpt: null,
    ambiguityReason: null,
    candidates: null,
  };
}
