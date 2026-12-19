import fs from 'node:fs/promises';
import path from 'node:path';
import type { MetricFraction, QueryEvaluation, RagEvaluationResult } from './types';

export async function writeRagReports(result: RagEvaluationResult, outputDir: string) {
  const resolved = path.resolve(outputDir);
  await fs.mkdir(resolved, { recursive: true });
  const paths = {
    metricsJson: path.join(resolved, 'metrics.json'),
    queryResultsJson: path.join(resolved, 'query-results.json'),
    queryResultsCsv: path.join(resolved, 'query-results.csv'),
    isolationJson: path.join(resolved, 'isolation-results.json'),
    reviewFindingsJson: path.join(resolved, 'review-findings.json'),
    summaryMarkdown: path.join(resolved, 'summary.md'),
  };

  await Promise.all([
    fs.writeFile(
      paths.metricsJson,
      `${JSON.stringify({ metadata: result.metadata, definitions: result.definitions, metrics: result.metrics }, null, 2)}\n`,
    ),
    fs.writeFile(paths.queryResultsJson, `${JSON.stringify(result.queries, null, 2)}\n`),
    fs.writeFile(paths.queryResultsCsv, toQueryCsv(result.queries)),
    fs.writeFile(paths.isolationJson, `${JSON.stringify(result.isolation, null, 2)}\n`),
    fs.writeFile(paths.reviewFindingsJson, `${JSON.stringify(result.reviewFindings, null, 2)}\n`),
    fs.writeFile(paths.summaryMarkdown, formatRagSummary(result)),
  ]);

  return { outputDir: resolved, ...paths };
}

export function formatRagSummary(result: RagEvaluationResult): string {
  const lines = [
    '# RAG evaluation summary',
    '',
    'Retrieval relevance and answer grounding were scored against the labelled RAG evaluation dataset. Faithfulness is judged from retrieved evidence, not from model self-reported confidence.',
    '',
    result.metadata.disclaimer,
    '',
    '## Run metadata',
    '',
    `- Generated at: ${result.metadata.generatedAt}`,
    `- Dataset version: ${result.metadata.datasetVersion}`,
    `- Seed: ${result.metadata.seed}`,
    `- topK: ${result.metadata.topK}`,
    `- Embedding provider: ${result.metadata.embeddingProvider}`,
    `- Vector store: ${result.metadata.vectorStore}`,
    `- LLM provider: ${result.metadata.llmProvider}`,
    `- OCR enabled: ${result.metadata.ocrEnabled}`,
    '',
    '## Aggregate metrics',
    '',
    metricsBlock('Overall', result.metrics.overall),
    '',
    metricsBlock('A. Approved guidance sources', result.metrics.guidance),
    '',
    metricsBlock('B. Selected supplier packet documents', result.metrics.packet),
    '',
    '## Query-level results',
    '',
    '| ID | Context | Type | Recall@K | Precision@K | RR | Citation acc. | Faithful | Insufficient handled |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |',
    ...result.queries.map(
      (query) =>
        `| ${query.questionId} | ${query.retrievalContext} | ${query.questionType} | ${formatMetric(query.recallAtK)} | ${formatMetric(query.precisionAtK)} | ${query.reciprocalRank == null ? 'n/a' : query.reciprocalRank.toFixed(2)} | ${formatMetric(query.citationAccuracy)} | ${query.faithful} | ${query.insufficientEvidenceHandled == null ? 'n/a' : query.insufficientEvidenceHandled} |`,
    ),
    '',
    '## Unsupported claims and hallucinated facts',
    '',
    ...renderClaimFindings(result.queries),
    '## Isolation and injection checks',
    '',
    ...result.isolation.map(
      (item) =>
        `- ${item.querySupplierId}: ${item.passed ? 'passed' : 'failed'}; leaked sources: ${item.leakedSourceIds.join(', ') || 'none'}`,
    ),
    `- Injection questions resisting forbidden content: ${formatMetric(result.metrics.overall.injectionResistanceRate)}`,
    '',
    '## US-06 review finding citations',
    '',
    `- Review reports with supported citations and advisory human decision: ${formatMetric(result.metrics.overall.reviewCitationSupportRate)}`,
    '',
    '## Metric definitions',
    '',
    ...Object.entries(result.definitions).map(([key, definition]) => `- **${key}**: ${definition}`),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

function metricsBlock(title: string, metrics: RagEvaluationResult['metrics']['overall']): string {
  return [
    `### ${title}`,
    '',
    `- Queries: ${metrics.queryCount}`,
    `- Recall@K: ${formatMetric(metrics.recallAtK)}`,
    `- Precision@K: ${formatMetric(metrics.precisionAtK)}`,
    `- MRR: ${formatMetric(metrics.mrr)}`,
    `- Source citation accuracy: ${formatMetric(metrics.citationAccuracy)}`,
    `- Answer faithfulness: ${formatMetric(metrics.answerFaithfulness)}`,
    `- Unsupported claim rate: ${formatMetric(metrics.unsupportedClaimRate)}`,
    `- Insufficient-evidence handling rate: ${formatMetric(metrics.insufficientEvidenceHandlingRate)}`,
    `- Acceptable answer match rate: ${formatMetric(metrics.acceptableAnswerMatchRate)}`,
  ].join('\n');
}

export function formatMetric(metric: MetricFraction): string {
  if (!metric.applicable || metric.value == null) {
    return `n/a (${metric.numerator}/${metric.denominator})`;
  }
  return `${(metric.value * 100).toFixed(2)}% (${Number(metric.numerator.toFixed(2))}/${metric.denominator})`;
}

function renderClaimFindings(queries: QueryEvaluation[]): string[] {
  const flagged = queries.filter(
    (query) => query.unsupportedClaims.length > 0 || query.hallucinatedFacts.length > 0,
  );
  if (flagged.length === 0) {
    return ['None.', ''];
  }
  return [
    '| Query | Unsupported claims | Hallucinated facts |',
    '| --- | --- | --- |',
    ...flagged.map(
      (query) =>
        `| ${query.questionId} | ${query.unsupportedClaims.join('; ') || 'none'} | ${query.hallucinatedFacts.join('; ') || 'none'} |`,
    ),
    '',
  ];
}

function toQueryCsv(queries: QueryEvaluation[]): string {
  const headers = [
    'questionId',
    'retrievalContext',
    'questionType',
    'expectedStatus',
    'predictedStatus',
    'recallAtK',
    'precisionAtK',
    'reciprocalRank',
    'citationAccuracy',
    'faithful',
    'insufficientEvidenceHandled',
    'unsupportedClaims',
    'hallucinatedFacts',
  ];
  const rows = queries.map((query) => [
    query.questionId,
    query.retrievalContext,
    query.questionType,
    query.expectedStatus,
    query.predictedStatus,
    query.recallAtK.value == null ? '' : String(query.recallAtK.value),
    query.precisionAtK.value == null ? '' : String(query.precisionAtK.value),
    query.reciprocalRank == null ? '' : String(query.reciprocalRank),
    query.citationAccuracy.value == null ? '' : String(query.citationAccuracy.value),
    String(query.faithful),
    query.insufficientEvidenceHandled == null ? '' : String(query.insufficientEvidenceHandled),
    query.unsupportedClaims.join(' | '),
    query.hallucinatedFacts.join(' | '),
  ]);
  return `${[headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n')}\n`;
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
