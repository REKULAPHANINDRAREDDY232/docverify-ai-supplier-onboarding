import {
  average,
  divideCost,
  median,
  percentileNearestRank,
  summarizeLatency,
  summarizeProviderCost,
  summarizeTokens,
  unavailableCost,
} from '../../src/evaluation/performance/metrics';
import {
  containsCredentialLeak,
  sanitizePerformanceText,
} from '../../src/evaluation/performance/sanitize';
import { classifyFailure, EvaluationTimeoutError } from '../../src/evaluation/performance/timing';
import type { OperationSample } from '../../src/evaluation/performance/types';

function sample(overrides: Partial<OperationSample> = {}): OperationSample {
  return {
    operation: 'document_classification',
    scope: 'document',
    scenarioId: 'SCN-A01',
    documentId: 'doc-a01-reg',
    queryId: null,
    mimeType: 'application/pdf',
    status: 'ok',
    durationMs: 10,
    localDurationMs: 10,
    externalDurationMs: 0,
    locale: 'local',
    error: null,
    inputTokens: null,
    outputTokens: null,
    embeddingTokens: null,
    providerCost: null,
    ...overrides,
  };
}

describe('Performance evaluation metrics', () => {
  it('computes average, median, and nearest-rank P95', () => {
    const values = [1, 2, 3, 4, 100];
    expect(average(values)).toBe(22);
    expect(median(values)).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(
      percentileNearestRank(
        Array.from({ length: 20 }, (_, index) => index + 1),
        95,
      ),
    ).toBe(19);
  });

  it('reports P95 only when the successful sample size is large enough', () => {
    const small = summarizeLatency(
      Array.from({ length: 16 }, (_, index) => sample({ durationMs: index + 1 })),
    );
    const large = summarizeLatency(
      Array.from({ length: 20 }, (_, index) => sample({ durationMs: index + 1 })),
    );

    expect(small.p95Applicable).toBe(false);
    expect(small.p95Ms).toBeNull();
    expect(large.p95Applicable).toBe(true);
    expect(large.p95Ms).toBe(19);
    expect(large.averageMs).toBe(10.5);
  });

  it('excludes failures and timeouts from latency statistics', () => {
    const summary = summarizeLatency([
      sample({ durationMs: 10 }),
      sample({ durationMs: 30 }),
      sample({ status: 'failed', durationMs: 999, error: 'boom' }),
      sample({ status: 'timeout', durationMs: 5000, error: 'timed out' }),
      sample({ status: 'skipped', durationMs: null }),
    ]);

    expect(summary.sampleCount).toBe(2);
    expect(summary.failureCount).toBe(1);
    expect(summary.timeoutCount).toBe(1);
    expect(summary.skippedCount).toBe(1);
    expect(summary.averageMs).toBe(20);
    expect(summary.medianMs).toBe(20);
  });

  it('marks cost unavailable when no provider cost is reported', () => {
    const cost = summarizeProviderCost([sample(), sample({ inputTokens: 12, outputTokens: 4 })]);
    expect(cost.available).toBe(false);
    expect(cost.value).toBeNull();
    expect(divideCost(cost, 47, 'Cost per document').available).toBe(false);
    expect(unavailableCost('missing').value).toBeNull();
  });

  it('uses only explicit provider-reported cost values', () => {
    const cost = summarizeProviderCost([
      sample({ providerCost: 0.12 }),
      sample({ providerCost: 0.08 }),
      sample({ inputTokens: 100 }),
    ]);
    expect(cost.available).toBe(true);
    expect(cost.value).toBeCloseTo(0.2);
    expect(divideCost(cost, 2, 'Cost per document').value).toBeCloseTo(0.1);
  });

  it('reports token usage independently from cost', () => {
    const tokens = summarizeTokens([
      sample({ inputTokens: 11, outputTokens: 3 }),
      sample({ embeddingTokens: 20 }),
    ]);
    expect(tokens.available).toBe(true);
    expect(tokens.inputTokens).toBe(11);
    expect(tokens.outputTokens).toBe(3);
    expect(tokens.embeddingTokens).toBe(20);
  });

  it('redacts credentials and classifies timeouts', () => {
    const sanitized = sanitizePerformanceText('Authorization Bearer sk-secretvalue failed', [
      'sk-secretvalue',
    ]);
    expect(sanitized).not.toContain('sk-secretvalue');
    expect(containsCredentialLeak('token sk-secretvalue', ['sk-secretvalue'])).toBe(true);
    expect(classifyFailure(new EvaluationTimeoutError('OCR', 10)).status).toBe('timeout');
  });
});
