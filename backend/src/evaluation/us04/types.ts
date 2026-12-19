import type { Us04ClassificationType, Us04FieldKey, Us04FieldStatus } from './fields';

export type EvaluationOutcome = 'CORRECT' | 'PARTIAL' | 'INCORRECT';

export interface GroundTruthField {
  status: Us04FieldStatus;
  value: string | null;
  normalizedValue: string | null;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  ambiguityReason?: string | null;
  candidates?: string[] | null;
}

export interface PredictedField {
  status: Us04FieldStatus;
  value: string | null;
  normalizedValue: string | null;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  ambiguityReason: string | null;
  candidates: string[] | null;
}

export interface GroundTruthDocument {
  documentId: string;
  filename: string;
  relativeInputPath: string;
  mimeType: string;
  sha256: string;
  expectedClassification: string;
  expectedExtractedFields: Record<Us04FieldKey, GroundTruthField>;
}

export interface GroundTruthScenario {
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  scenarioId: string;
  category: string;
  title: string;
  documents: GroundTruthDocument[];
}

export interface DatasetIndexScenario {
  scenarioId: string;
  category: string;
  title: string;
  inputDir: string;
  groundTruthPath: string;
  documentCount: number;
}

export interface DatasetIndex {
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  fictionalOnly: boolean;
  scenarios: DatasetIndexScenario[];
}

export interface LoadedEvaluationDocument {
  scenarioId: string;
  category: string;
  documentId: string;
  filename: string;
  relativeInputPath: string;
  absoluteInputPath: string;
  mimeType: string;
  sha256: string;
  expectedClassification: string;
  expectedExtractedFields: Record<Us04FieldKey, GroundTruthField>;
}

export interface LoadedDataset {
  datasetRoot: string;
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  scenarios: GroundTruthScenario[];
  documents: LoadedEvaluationDocument[];
}

export interface FieldEvaluation {
  scenarioId: string;
  category: string;
  documentId: string;
  filename: string;
  fieldKey: Us04FieldKey;
  expectedStatus: Us04FieldStatus;
  predictedStatus: Us04FieldStatus;
  expectedValue: string | null;
  predictedValue: string | null;
  expectedNormalizedValue: string | null;
  predictedNormalizedValue: string | null;
  expectedComparisonValue: string | null;
  predictedComparisonValue: string | null;
  expectedCandidates: string[] | null;
  predictedCandidates: string[] | null;
  expectedPageNumber: number | null;
  predictedPageNumber: number | null;
  exactMatch: boolean;
  valueMatch: boolean;
  statusMatch: boolean;
  missingFieldDetected: boolean | null;
  uncertaintyIdentified: boolean | null;
  outcome: EvaluationOutcome;
  notes: string[];
}

export interface ClassificationEvaluation {
  scenarioId: string;
  category: string;
  documentId: string;
  filename: string;
  mimeType: string;
  expectedClassification: string;
  predictedClassification: string;
  isAmbiguous: boolean;
  matchedSignals: string[];
  correct: boolean;
  parseWarnings: string[];
  error: string | null;
  ocrUsed: boolean;
  extractionMethod: string | null;
}

export interface DocumentEvaluation {
  classification: ClassificationEvaluation;
  fields: FieldEvaluation[];
}

export interface MetricFraction {
  numerator: number;
  denominator: number;
  value: number | null;
  applicable: boolean;
}

export interface FieldMetricBreakdown {
  fieldKey: Us04FieldKey;
  supportExtracted: number;
  supportMissing: number;
  supportUnreadable: number;
  supportAmbiguous: number;
  exactMatch: MetricFraction;
  precision: MetricFraction;
  recall: MetricFraction;
  missingFieldDetection: MetricFraction;
  uncertaintyIdentification: MetricFraction;
  correct: number;
  partial: number;
  incorrect: number;
}

export interface ClassificationMetricBreakdown {
  documentType: string;
  support: number;
  correct: number;
  accuracy: MetricFraction;
}

export interface Us04Metrics {
  classificationAccuracy: MetricFraction;
  classificationByDocumentType: ClassificationMetricBreakdown[];
  fieldExactMatchAccuracy: MetricFraction;
  fieldPrecision: MetricFraction;
  fieldRecall: MetricFraction;
  overallExtractionAccuracy: MetricFraction;
  missingFieldDetectionRate: MetricFraction;
  uncertaintyIdentificationRate: MetricFraction;
  uncertaintyExactStatusRate: MetricFraction;
  fieldBreakdown: FieldMetricBreakdown[];
  outcomeCounts: {
    correct: number;
    partial: number;
    incorrect: number;
    total: number;
  };
  incorrectExtractions: number;
  partiallyCorrectExtractions: number;
  missingValuesCountedAsCorrectExtractions: number;
}

export interface Us04RunMetadata {
  story: 'US-04';
  generatedAt: string;
  datasetRoot: string;
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  pipeline: {
    parser: 'parseDocumentBuffer';
    classifier: 'identifyDocumentType';
    extractor: 'extractFieldsFromPages';
    llmProvider: string;
    ocrEnabled: boolean;
    ocrProvider: string;
  };
  documentCount: number;
  fieldEvaluationCount: number;
  hashVerification: 'passed' | 'skipped';
  disclaimer: string;
}

export interface Us04EvaluationResult {
  metadata: Us04RunMetadata;
  metrics: Us04Metrics;
  documents: DocumentEvaluation[];
  definitions: Record<string, string>;
}

export type ExpectedClassification = Us04ClassificationType | string;
