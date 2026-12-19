import type { PromptConfiguration, PromptConfigurationId } from '../../prompts/configurations';

export interface MetricValue {
  value: number | null;
  applicable: boolean;
  display: string;
}

export interface ConfigurationMetrics {
  extractionAccuracy: MetricValue;
  classificationAccuracy: MetricValue;
  verificationPrecision: MetricValue;
  verificationRecall: MetricValue;
  verificationF1: MetricValue;
  retrievalRecallAtK: MetricValue;
  faithfulness: MetricValue;
  processingTimeMs: MetricValue;
  cost: {
    available: boolean;
    value: number | null;
    display: string;
    reason: string;
  };
}

export interface ConfigurationRunResult {
  configuration: PromptConfiguration;
  metrics: ConfigurationMetrics;
  llmInvoked: boolean;
  llmCallCount: number;
  promptVersions: Record<string, string>;
  caseIds: {
    documents: string[];
    scenarios: string[];
    questions: string[];
  };
  tokenUsage: {
    available: boolean;
    inputTokens: number | null;
    outputTokens: number | null;
  };
  notes: string[];
}

export interface SelectionResult {
  selectedId: PromptConfigurationId;
  selectedName: string;
  rationale: string;
  scores: Record<PromptConfigurationId, number | null>;
  tieBreak: string;
}

export interface PromptOptimizationResult {
  metadata: {
    generatedAt: string;
    datasetVersion: string;
    seed: number;
    llmProvider: string;
    model: string;
    modelConfigConstant: boolean;
    ocrEnabled: boolean;
    sameTestCases: boolean;
    disclaimer: string;
  };
  configurations: ConfigurationRunResult[];
  comparisonTable: Array<Record<string, string>>;
  selection: SelectionResult;
  strengthsAndWeaknesses: Record<
    PromptConfigurationId,
    { strengths: string[]; weaknesses: string[] }
  >;
  configurationDifferences: Array<{
    setting: string;
    A: string;
    B: string;
    C: string;
  }>;
}
