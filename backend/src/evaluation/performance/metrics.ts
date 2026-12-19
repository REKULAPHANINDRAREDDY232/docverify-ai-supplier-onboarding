import type {
  CostMetric,
  LatencySummary,
  OperationSample,
  PerformanceOperation,
  TokenUsageSummary,
} from './types';

export const P95_MINIMUM_SAMPLE_SIZE = 20;

export const PERFORMANCE_METRIC_DEFINITIONS: Record<string, string> = {
  averageMs: 'Arithmetic mean of successful operation durations.',
  medianMs:
    'Median of successful operation durations. For an even sample count, the mean of the two central values.',
  p95Ms:
    'Nearest-rank 95th percentile of successful durations. Reported only when at least 20 successful samples are available.',
  localProcessingTime:
    'Duration spent in in-process work such as PDF parsing, Tesseract OCR, deterministic extraction, local embeddings, in-memory retrieval, and deterministic verification or Q&A.',
  externalApiTime:
    'Duration spent waiting on an external provider such as an OpenAI-compatible LLM, remote embeddings, or Qdrant.',
  providerReportedCost:
    'Cost taken only from an explicit provider response field. Pricing is never inferred from token counts.',
  costUnavailable:
    'If the provider does not report cost, token usage is retained when available and cost is marked unavailable.',
  failuresAndTimeouts:
    'Failed and timed-out operations are counted separately and excluded from latency averages, medians, and P95.',
};

export function average(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function median(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

export function percentileNearestRank(values: number[], percentile: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.ceil((percentile / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function summarizeLatency(
  samples: OperationSample[],
  p95MinimumSampleSize = P95_MINIMUM_SAMPLE_SIZE,
): LatencySummary {
  const successful = samples.filter(
    (sample) => sample.status === 'ok' && sample.durationMs != null,
  );
  const durations = successful.map((sample) => sample.durationMs as number);
  const localDurations = successful
    .map((sample) => sample.localDurationMs)
    .filter((value): value is number => value != null);
  const externalDurations = successful
    .map((sample) => sample.externalDurationMs)
    .filter((value): value is number => value != null);
  const p95Applicable = durations.length >= p95MinimumSampleSize;

  return {
    sampleCount: successful.length,
    failureCount: samples.filter((sample) => sample.status === 'failed').length,
    timeoutCount: samples.filter((sample) => sample.status === 'timeout').length,
    skippedCount: samples.filter((sample) => sample.status === 'skipped').length,
    averageMs: average(durations),
    medianMs: median(durations),
    p95Ms: p95Applicable ? percentileNearestRank(durations, 95) : null,
    p95Applicable,
    minMs: durations.length > 0 ? Math.min(...durations) : null,
    maxMs: durations.length > 0 ? Math.max(...durations) : null,
    localAverageMs: average(localDurations),
    externalAverageMs: average(externalDurations),
  };
}

export function unavailableCost(reason: string): CostMetric {
  return {
    available: false,
    value: null,
    currency: null,
    reason,
  };
}

export function reportedCost(value: number, reason: string): CostMetric {
  return {
    available: true,
    value,
    currency: null,
    reason,
  };
}

export function summarizeProviderCost(samples: OperationSample[]): CostMetric {
  const reported = samples
    .map((sample) => sample.providerCost)
    .filter((value): value is number => value != null);
  if (reported.length === 0) {
    return unavailableCost(
      'Provider pricing or cost fields were unavailable. Token usage is reported separately when a provider returned it.',
    );
  }
  return reportedCost(
    reported.reduce((total, value) => total + value, 0),
    'Sum of explicit provider-reported cost values. No catalogue pricing was applied.',
  );
}

export function divideCost(total: CostMetric, denominator: number, label: string): CostMetric {
  if (!total.available || total.value == null) {
    return unavailableCost(total.reason);
  }
  if (denominator <= 0) {
    return unavailableCost(`${label} is unavailable because the denominator is zero.`);
  }
  return reportedCost(total.value / denominator, `${label} from provider-reported cost only.`);
}

export function summarizeTokens(samples: OperationSample[]): TokenUsageSummary {
  const input = sumKnown(samples.map((sample) => sample.inputTokens));
  const output = sumKnown(samples.map((sample) => sample.outputTokens));
  const embedding = sumKnown(samples.map((sample) => sample.embeddingTokens));
  const available = input.available || output.available || embedding.available;

  return {
    available,
    inputTokens: input.available ? input.total : null,
    outputTokens: output.available ? output.total : null,
    embeddingTokens: embedding.available ? embedding.total : null,
    reason: available
      ? 'Token counts come from provider usage fields.'
      : 'No provider token usage was returned. Local deterministic processing does not emit provider tokens.',
  };
}

export function emptyLatencyByOperation(
  operations: PerformanceOperation[],
): Record<PerformanceOperation, LatencySummary> {
  return Object.fromEntries(
    operations.map((operation) => [operation, summarizeLatency([])]),
  ) as Record<PerformanceOperation, LatencySummary>;
}

function sumKnown(values: Array<number | null>): { available: boolean; total: number } {
  const known = values.filter((value): value is number => value != null);
  return {
    available: known.length > 0,
    total: known.reduce((total, value) => total + value, 0),
  };
}
