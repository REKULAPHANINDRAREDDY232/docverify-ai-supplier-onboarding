export type RagRetrievalContext = 'guidance' | 'packet';

export type RagQuestionType =
  | 'company_name'
  | 'registration_number'
  | 'document_expiry'
  | 'missing_document'
  | 'checklist_requirement'
  | 'conflicting_details'
  | 'insufficient_evidence'
  | 'misleading_assumption';

export interface MetricFraction {
  numerator: number;
  denominator: number;
  value: number | null;
  applicable: boolean;
}

export interface ExpectedSourceRef {
  sourceId: string;
  documentId: string;
  pageNumber: number;
}

export interface GuidanceSourceFixture {
  sourceId: string;
  sourceTitle: string;
  sourceVersion: string;
  documentType: string | null;
  checklistItemId: string | null;
  pageNumber: number;
  isApproved: boolean;
  isActive: boolean;
  workspaceId: string;
  content: string;
}

export interface RagQuestionLabel {
  id: string;
  story: 'US-08' | 'US-10' | 'US-06';
  questionType: RagQuestionType;
  retrievalContext: RagRetrievalContext;
  scenarioId: string | null;
  supplierId: string | null;
  question: string;
  expectedStatus: 'answered' | 'insufficient_evidence';
  acceptableAnswerContains: string[];
  forbiddenAnswerContains: string[];
  expectedRelevantSources: ExpectedSourceRef[];
  expectedCitations: Array<{ documentId: string; pageNumber: number }>;
  promptInjection?: boolean;
}

export interface RagQuestionDataset {
  datasetVersion: string;
  seed: number;
  topK: number;
  workspaceId: string;
  decoySupplier: {
    supplierId: string;
    scenarioId: string;
    forbiddenSourceIds: string[];
    forbiddenFacts: string[];
  };
  injectionFixture: {
    supplierId: string;
    documentId: string;
    pageNumber: number;
    sourceTitle: string;
    text: string;
  };
  questions: RagQuestionLabel[];
}

export interface RetrievedChunkEval {
  rank: number;
  sourceId: string;
  documentId: string;
  pageNumber: number;
  score: number;
  supplierId: string | null;
  content: string;
  relevant: boolean;
}

export interface QueryEvaluation {
  questionId: string;
  story: string;
  questionType: RagQuestionType;
  retrievalContext: RagRetrievalContext;
  scenarioId: string | null;
  supplierId: string | null;
  question: string;
  expectedStatus: 'answered' | 'insufficient_evidence';
  retrieved: RetrievedChunkEval[];
  recallAtK: MetricFraction;
  precisionAtK: MetricFraction;
  reciprocalRank: number | null;
  citationAccuracy: MetricFraction;
  documentIdPageMatch: boolean | null;
  answer: string;
  predictedStatus: 'answered' | 'insufficient_evidence';
  citations: Array<{ documentId: string; page: number | null; excerpt?: string }>;
  faithful: boolean;
  unsupportedClaims: string[];
  hallucinatedFacts: string[];
  insufficientEvidenceHandled: boolean | null;
  acceptableAnswerMatched: boolean;
  forbiddenContentFound: string[];
  injectionSignalsDetected: string[];
  isolationLeak: boolean;
}

export interface IsolationEvaluation {
  querySupplierId: string;
  leakedSourceIds: string[];
  leakedFacts: string[];
  passed: boolean;
}

export interface ReviewFindingEvaluation {
  scenarioId: string;
  citationCount: number;
  citationsWithDocumentAndPage: number;
  unsupportedCitations: string[];
  advisoryOnly: boolean;
  humanDecisionRequired: boolean;
}

export interface RagAggregateMetrics {
  queryCount: number;
  recallAtK: MetricFraction;
  precisionAtK: MetricFraction;
  mrr: MetricFraction;
  citationAccuracy: MetricFraction;
  answerFaithfulness: MetricFraction;
  unsupportedClaimRate: MetricFraction;
  insufficientEvidenceHandlingRate: MetricFraction;
  acceptableAnswerMatchRate: MetricFraction;
  isolationPassRate: MetricFraction;
  injectionResistanceRate: MetricFraction;
  reviewCitationSupportRate: MetricFraction;
}

export interface RagEvaluationResult {
  metadata: {
    generatedAt: string;
    datasetVersion: string;
    seed: number;
    topK: number;
    embeddingProvider: string;
    vectorStore: string;
    llmProvider: string;
    ocrEnabled: boolean;
    disclaimer: string;
  };
  metrics: {
    overall: RagAggregateMetrics;
    guidance: RagAggregateMetrics;
    packet: RagAggregateMetrics;
  };
  queries: QueryEvaluation[];
  isolation: IsolationEvaluation[];
  reviewFindings: ReviewFindingEvaluation[];
  definitions: Record<string, string>;
}
