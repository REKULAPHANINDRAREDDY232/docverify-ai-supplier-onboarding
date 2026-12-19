import fs from 'node:fs/promises';
import path from 'node:path';
import { containsCredentialLeak, sanitizePerformanceText } from './sanitize';
import type {
  CostMetric,
  LatencySummary,
  PerformanceEvaluationResult,
  PerformanceOperation,
  TokenUsageSummary,
} from './types';

const OPERATION_LABELS: Record<PerformanceOperation, string> = {
  pdf_text_extraction: 'PDF text extraction',
  ocr_processing: 'OCR processing',
  document_classification: 'Document classification',
  structured_field_extraction: 'Structured field extraction',
  embedding_generation: 'Embedding generation',
  rag_retrieval: 'RAG retrieval',
  verification_processing: 'Verification processing',
  qa_response: 'Q&A response',
  total_document_processing: 'Total document processing',
  total_supplier_packet_processing: 'Total supplier packet processing',
};

export async function writePerformanceReports(
  result: PerformanceEvaluationResult,
  outputDir: string,
) {
  const resolved = path.resolve(outputDir);
  await fs.mkdir(resolved, { recursive: true });
  const summary = formatPerformanceSummary(result);
  assertNoCredentialLeak(summary);
  const paths = {
    metricsJson: path.join(resolved, 'metrics.json'),
    samplesJson: path.join(resolved, 'samples.json'),
    samplesCsv: path.join(resolved, 'samples.csv'),
    failuresJson: path.join(resolved, 'failures.json'),
    summaryMarkdown: path.join(resolved, 'summary.md'),
  };

  const metricsPayload = sanitizePerformanceText(
    `${JSON.stringify(
      {
        metadata: result.metadata,
        definitions: result.definitions,
        latency: result.latency,
        usage: result.usage,
        packets: result.packets,
      },
      null,
      2,
    )}\n`,
  );
  const samplesPayload = sanitizePerformanceText(`${JSON.stringify(result.samples, null, 2)}\n`);
  const failuresPayload = sanitizePerformanceText(`${JSON.stringify(result.failures, null, 2)}\n`);
  assertNoCredentialLeak(metricsPayload);
  assertNoCredentialLeak(samplesPayload);
  assertNoCredentialLeak(failuresPayload);

  await Promise.all([
    fs.writeFile(paths.metricsJson, metricsPayload),
    fs.writeFile(paths.samplesJson, samplesPayload),
    fs.writeFile(paths.samplesCsv, toSampleCsv(result)),
    fs.writeFile(paths.failuresJson, failuresPayload),
    fs.writeFile(paths.summaryMarkdown, summary),
  ]);

  return { outputDir: resolved, ...paths };
}

export function formatPerformanceSummary(result: PerformanceEvaluationResult): string {
  const lines = [
    '# Performance and cost evaluation summary',
    '',
    result.metadata.disclaimer,
    '',
    '## Run metadata',
    '',
    `- Generated at: ${result.metadata.generatedAt}`,
    `- Dataset version: ${result.metadata.datasetVersion}`,
    `- Seed: ${result.metadata.seed}`,
    `- Documents: ${result.metadata.documentCount}`,
    `- Supplier packets: ${result.metadata.scenarioCount}`,
    `- Q&A requests: ${result.metadata.qaQueryCount}`,
    `- Hash verification: ${result.metadata.hashVerification}`,
    `- OCR enabled: ${result.metadata.ocrEnabled}`,
    `- OCR warmup completed: ${result.metadata.ocrWarmedUp}`,
    `- LLM provider: ${result.metadata.llmProvider}`,
    `- Embedding provider: ${result.metadata.embeddingProvider}`,
    `- Vector store: ${result.metadata.vectorStore}`,
    `- Timeout: ${result.metadata.timeoutMs} ms`,
    `- P95 minimum sample size: ${result.metadata.p95MinimumSampleSize}`,
    '',
    '## Latency by operation',
    '',
    '| Operation | Samples | Failures | Timeouts | Skipped | Average ms | Median ms | P95 ms | Local avg ms | External avg ms |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(result.latency).map(
      ([operation, summary]) =>
        `| ${OPERATION_LABELS[operation as PerformanceOperation]} | ${summary.sampleCount} | ${summary.failureCount} | ${summary.timeoutCount} | ${summary.skippedCount} | ${formatMs(summary.averageMs)} | ${formatMs(summary.medianMs)} | ${formatP95(summary)} | ${formatMs(summary.localAverageMs)} | ${formatMs(summary.externalAverageMs)} |`,
    ),
    '',
    '## Token usage and cost',
    '',
    ...formatTokens(result.usage.tokens),
    `- Provider-reported cost: ${formatCost(result.usage.providerReportedCost)}`,
    `- Cost per document: ${formatCost(result.usage.costPerDocument)}`,
    `- Cost per supplier packet: ${formatCost(result.usage.costPerSupplierPacket)}`,
    `- Cost per Q&A request: ${formatCost(result.usage.costPerQaRequest)}`,
    '',
    '## Failures and timeouts',
    '',
  ];

  if (result.failures.length === 0) {
    lines.push('None.', '');
  } else {
    lines.push(
      '| Operation | Scenario | Document | Query | Status | Error |',
      '| --- | --- | --- | --- | --- | --- |',
      ...result.failures.map(
        (failure) =>
          `| ${failure.operation} | ${failure.scenarioId ?? ''} | ${failure.documentId ?? ''} | ${failure.queryId ?? ''} | ${failure.status} | ${failure.error} |`,
      ),
      '',
    );
  }

  lines.push(
    '## Metric definitions',
    '',
    ...Object.entries(result.definitions).map(([key, definition]) => `- **${key}**: ${definition}`),
    '',
    '## Reproducibility',
    '',
    'Re-run `npm run eval:performance` from `backend/` against the same generated dataset and pipeline settings. Latency varies with machine load and OCR runtime. Cost remains unavailable unless a provider response includes an explicit cost field.',
    '',
  );

  return `${lines.join('\n')}\n`;
}

function formatTokens(tokens: TokenUsageSummary): string[] {
  if (!tokens.available) {
    return [
      `- Input tokens: unavailable`,
      `- Output tokens: unavailable`,
      `- Embedding tokens: unavailable`,
      `- Token usage note: ${tokens.reason}`,
    ];
  }
  return [
    `- Input tokens: ${tokens.inputTokens ?? 'unavailable'}`,
    `- Output tokens: ${tokens.outputTokens ?? 'unavailable'}`,
    `- Embedding tokens: ${tokens.embeddingTokens ?? 'unavailable'}`,
    `- Token usage note: ${tokens.reason}`,
  ];
}

function formatCost(metric: CostMetric): string {
  if (!metric.available || metric.value == null) {
    return `unavailable (${metric.reason})`;
  }
  return `${metric.value} (${metric.reason})`;
}

function formatMs(value: number | null): string {
  return value == null ? 'n/a' : value.toFixed(2);
}

function formatP95(summary: LatencySummary): string {
  if (!summary.p95Applicable || summary.p95Ms == null) {
    return `n/a (n=${summary.sampleCount})`;
  }
  return summary.p95Ms.toFixed(2);
}

function toSampleCsv(result: PerformanceEvaluationResult): string {
  const headers = [
    'operation',
    'scope',
    'scenarioId',
    'documentId',
    'queryId',
    'mimeType',
    'status',
    'durationMs',
    'localDurationMs',
    'externalDurationMs',
    'locale',
    'inputTokens',
    'outputTokens',
    'embeddingTokens',
    'providerCost',
    'error',
  ];
  const rows = result.samples.map((sample) => [
    sample.operation,
    sample.scope,
    sample.scenarioId ?? '',
    sample.documentId ?? '',
    sample.queryId ?? '',
    sample.mimeType ?? '',
    sample.status,
    sample.durationMs == null ? '' : String(sample.durationMs),
    sample.localDurationMs == null ? '' : String(sample.localDurationMs),
    sample.externalDurationMs == null ? '' : String(sample.externalDurationMs),
    sample.locale,
    sample.inputTokens == null ? '' : String(sample.inputTokens),
    sample.outputTokens == null ? '' : String(sample.outputTokens),
    sample.embeddingTokens == null ? '' : String(sample.embeddingTokens),
    sample.providerCost == null ? '' : String(sample.providerCost),
    sample.error ?? '',
  ]);
  return sanitizePerformanceText(
    `${[headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n')}\n`,
  );
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function assertNoCredentialLeak(payload: string): void {
  if (containsCredentialLeak(payload)) {
    throw new Error('Performance report contained a credential value and was not written.');
  }
}
