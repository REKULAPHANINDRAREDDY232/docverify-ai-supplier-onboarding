import type { FindingOrigin } from '../../verification/types';
import type { Us05Category, Us05VerificationStatus } from './categories';

export interface MetricFraction {
  numerator: number;
  denominator: number;
  value: number | null;
  applicable: boolean;
}

export interface GroundTruthFinding {
  findingId: string;
  status: Us05VerificationStatus;
  origin: FindingOrigin;
  explanation: string;
}

export interface GroundTruthChecklistItem {
  checklistItemId: string;
  title: string;
  documentTypeCode: string | null;
  expectedStatus: Us05VerificationStatus;
  explanation: string;
}

export interface GroundTruthDocumentRef {
  documentId: string;
  filename: string;
  relativeInputPath: string;
  mimeType: string;
  sha256: string;
  selectedDocumentType: string;
  expectedClassification: string;
}

export interface Us05Scenario {
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  scenarioId: string;
  category: string;
  title: string;
  profile: {
    legalName: string;
    tradingName: string | null;
    registrationNumber: string | null;
  };
  requiredDocumentTypes: string[];
  documents: GroundTruthDocumentRef[];
  expectedVerificationResults: GroundTruthFinding[];
  expectedChecklistReferences: GroundTruthChecklistItem[];
  mutation: unknown;
}

export interface LoadedUs05Document extends GroundTruthDocumentRef {
  absoluteInputPath: string;
}

export interface LoadedUs05Scenario extends Omit<Us05Scenario, 'documents'> {
  documents: LoadedUs05Document[];
}

export interface LoadedUs05Dataset {
  datasetRoot: string;
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  scenarios: LoadedUs05Scenario[];
}

export type EvaluationTrack = 'DETERMINISTIC_RULE' | 'AI_INTERPRETATION' | 'PACKET';

export interface ItemEvaluation {
  scenarioId: string;
  scenarioCategory: string;
  itemId: string;
  itemKind: 'finding' | 'checklist' | 'packet';
  category: Us05Category | 'complete_packet';
  track: EvaluationTrack;
  expectedStatus: Us05VerificationStatus;
  predictedStatus: Us05VerificationStatus;
  expectedOrigin: FindingOrigin | null;
  predictedOrigin: FindingOrigin | null;
  exactStatusMatch: boolean;
  expectedIssue: boolean;
  predictedIssue: boolean;
  binaryOutcome: 'TP' | 'TN' | 'FP' | 'FN';
  falsePositiveFlag: boolean;
  missedInconsistency: boolean;
  missedIssue: boolean;
  ambiguousOrMissingGold: boolean;
  ambiguousHandlingCorrect: boolean | null;
  unsupportedConfirmed: boolean;
  originMismatch: boolean;
  explanation: string | null;
  predictedExplanation: string | null;
}

export interface ConfusionMatrix {
  labels: Us05VerificationStatus[];
  counts: Record<Us05VerificationStatus, Record<Us05VerificationStatus, number>>;
}

export interface BinaryConfusionCounts {
  tp: number;
  tn: number;
  fp: number;
  fn: number;
}

export interface CategoryMetrics {
  category: string;
  support: number;
  exactStatusAccuracy: MetricFraction;
  confusion: BinaryConfusionCounts;
  precision: MetricFraction;
  recall: MetricFraction;
  f1: MetricFraction;
  accuracy: MetricFraction;
  statusConfusionMatrix: ConfusionMatrix;
  falsePositiveFlags: number;
  missedInconsistencies: number;
  missedIssues: number;
  unsupportedConfirmed: number;
}

export interface PacketEvaluation {
  scenarioId: string;
  scenarioCategory: string;
  title: string;
  expectedPacketStatus: Us05VerificationStatus;
  predictedPacketStatus: Us05VerificationStatus;
  exactItemMatches: number;
  itemCount: number;
  exactPacketMatch: boolean;
  binaryOutcome: 'TP' | 'TN' | 'FP' | 'FN';
  falsePositiveFlag: boolean;
  missedInconsistency: boolean;
  advisoryOnly: boolean;
  humanDecisionRequired: boolean;
  deterministicFindingCount: number;
  aiInterpretationCount: number;
}

export interface Us05Metrics {
  byCategory: Record<Us05Category, CategoryMetrics>;
  deterministicFindings: CategoryMetrics;
  llmAssistedInterpretations: CategoryMetrics;
  completePacket: CategoryMetrics;
  overall: CategoryMetrics;
}

export interface Us05RunMetadata {
  story: 'US-05';
  generatedAt: string;
  datasetRoot: string;
  datasetVersion: string;
  seed: number;
  referenceDate: string;
  pipeline: {
    extraction: 'parseDocumentBuffer → identifyDocumentType → extractFieldsFromPages';
    verification: 'buildSupplierVerificationReport';
    llmProvider: string;
    llmAssistedEvaluated: boolean;
    ocrEnabled: boolean;
  };
  scenarioCount: number;
  hashVerification: 'passed' | 'skipped';
  disclaimer: string;
}

export interface Us05EvaluationResult {
  metadata: Us05RunMetadata;
  metrics: Us05Metrics;
  items: ItemEvaluation[];
  packets: PacketEvaluation[];
  falsePositiveFlags: ItemEvaluation[];
  missedInconsistencies: ItemEvaluation[];
  ambiguousMatching: ItemEvaluation[];
  unsupportedConfirmedFindings: ItemEvaluation[];
  definitions: Record<string, string>;
}
