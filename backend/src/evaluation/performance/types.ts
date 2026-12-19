export type PerformanceOperation =
  | 'pdf_text_extraction'
  | 'ocr_processing'
  | 'document_classification'
  | 'structured_field_extraction'
  | 'embedding_generation'
  | 'rag_retrieval'
  | 'verification_processing'
  | 'qa_response'
  | 'total_document_processing'
  | 'total_supplier_packet_processing';

export type ProcessingLocale = 'local' | 'external';

export type OperationStatus = 'ok' | 'failed' | 'timeout' | 'skipped';

export interface LatencySummary {
  sampleCount: number;
  failureCount: number;
  timeoutCount: number;
  skippedCount: number;
  averageMs: number | null;
  medianMs: number | null;
  p95Ms: number | null;
  p95Applicable: boolean;
  minMs: number | null;
  maxMs: number | null;
  localAverageMs: number | null;
  externalAverageMs: number | null;
}

export interface CostMetric {
  available: boolean;
  value: number | null;
  currency: string | null;
  reason: string;
}

export interface TokenUsageSummary {
  available: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  embeddingTokens: number | null;
  reason: string;
}

export interface OperationSample {
  operation: PerformanceOperation;
  scope: 'document' | 'packet' | 'query' | 'retrieval';
  scenarioId: string | null;
  documentId: string | null;
  queryId: string | null;
  mimeType: string | null;
  status: OperationStatus;
  durationMs: number | null;
  localDurationMs: number | null;
  externalDurationMs: number | null;
  locale: ProcessingLocale;
  error: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  embeddingTokens: number | null;
  providerCost: number | null;
}

export interface FailureRecord {
  operation: PerformanceOperation;
  scenarioId: string | null;
  documentId: string | null;
  queryId: string | null;
  status: 'failed' | 'timeout';
  error: string;
}

export interface PacketCostSummary {
  scenarioId: string;
  documentCount: number;
  qaRequestCount: number;
  costPerPacket: CostMetric;
  costPerDocument: CostMetric;
  costPerQaRequest: CostMetric;
}

export interface PerformanceEvaluationResult {
  metadata: {
    generatedAt: string;
    datasetRoot: string;
    datasetVersion: string;
    seed: number;
    referenceDate: string;
    hashVerification: 'passed' | 'skipped';
    documentCount: number;
    scenarioCount: number;
    qaQueryCount: number;
    ocrEnabled: boolean;
    ocrWarmedUp: boolean;
    llmProvider: string;
    embeddingProvider: string;
    vectorStore: string;
    timeoutMs: number;
    p95MinimumSampleSize: number;
    disclaimer: string;
  };
  latency: Record<PerformanceOperation, LatencySummary>;
  usage: {
    tokens: TokenUsageSummary;
    providerReportedCost: CostMetric;
    costPerDocument: CostMetric;
    costPerSupplierPacket: CostMetric;
    costPerQaRequest: CostMetric;
  };
  packets: PacketCostSummary[];
  samples: OperationSample[];
  failures: FailureRecord[];
  definitions: Record<string, string>;
}
