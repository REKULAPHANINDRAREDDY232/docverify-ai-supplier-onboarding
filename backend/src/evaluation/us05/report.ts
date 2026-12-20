import fs from 'node:fs/promises';
import path from 'node:path';
import { US05_CATEGORIES, US05_VERIFICATION_STATUSES } from './categories';
import type {
  CategoryMetrics,
  ConfusionMatrix,
  ItemEvaluation,
  MetricFraction,
  Us05EvaluationResult,
} from './types';

export interface WrittenUs05ReportPaths {
  outputDir: string;
  metricsJson: string;
  itemResultsJson: string;
  packetResultsJson: string;
  itemResultsCsv: string;
  packetResultsCsv: string;
  confusionMatricesJson: string;
  summaryMarkdown: string;
}

export async function writeUs05Reports(
  result: Us05EvaluationResult,
  outputDir: string,
): Promise<WrittenUs05ReportPaths> {
  const resolvedDir = path.resolve(outputDir);
  await fs.mkdir(resolvedDir, { recursive: true });

  const paths: WrittenUs05ReportPaths = {
    outputDir: resolvedDir,
    metricsJson: path.join(resolvedDir, 'metrics.json'),
    itemResultsJson: path.join(resolvedDir, 'item-results.json'),
    packetResultsJson: path.join(resolvedDir, 'packet-results.json'),
    itemResultsCsv: path.join(resolvedDir, 'item-results.csv'),
    packetResultsCsv: path.join(resolvedDir, 'packet-results.csv'),
    confusionMatricesJson: path.join(resolvedDir, 'confusion-matrices.json'),
    summaryMarkdown: path.join(resolvedDir, 'summary.md'),
  };

  const confusionMatrices = {
    overall: result.metrics.overall.statusConfusionMatrix,
    deterministicFindings: result.metrics.deterministicFindings.statusConfusionMatrix,
    llmAssistedInterpretations: result.metrics.llmAssistedInterpretations.statusConfusionMatrix,
    completePacket: result.metrics.completePacket.statusConfusionMatrix,
    byCategory: Object.fromEntries(
      US05_CATEGORIES.map((category) => [
        category,
        result.metrics.byCategory[category].statusConfusionMatrix,
      ]),
    ),
  };

  await Promise.all([
    fs.writeFile(
      paths.metricsJson,
      `${JSON.stringify(
        { metadata: result.metadata, definitions: result.definitions, metrics: result.metrics },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    fs.writeFile(paths.itemResultsJson, `${JSON.stringify(result.items, null, 2)}\n`, 'utf8'),
    fs.writeFile(paths.packetResultsJson, `${JSON.stringify(result.packets, null, 2)}\n`, 'utf8'),
    fs.writeFile(paths.itemResultsCsv, toItemCsv(result.items), 'utf8'),
    fs.writeFile(paths.packetResultsCsv, toPacketCsv(result), 'utf8'),
    fs.writeFile(
      paths.confusionMatricesJson,
      `${JSON.stringify(confusionMatrices, null, 2)}\n`,
      'utf8',
    ),
    fs.writeFile(paths.summaryMarkdown, formatUs05Summary(result), 'utf8'),
  ]);

  return paths;
}

export function formatUs05Summary(result: Us05EvaluationResult): string {
  const { metadata, metrics } = result;
  const lines: string[] = [
    '# US-05 evaluation summary',
    '',
    'Supplier verification findings and checklist results were scored against the Phase 4 synthetic ground-truth labels. Scores below were calculated from live system output.',
    '',
    metadata.disclaimer,
    '',
    '## Run metadata',
    '',
    `- Generated at: ${metadata.generatedAt}`,
    `- Dataset version: ${metadata.datasetVersion}`,
    `- Dataset seed: ${metadata.seed}`,
    `- Reference date: ${metadata.referenceDate}`,
    `- Packets evaluated: ${metadata.scenarioCount}`,
    `- Extraction pipeline: ${metadata.pipeline.extraction}`,
    `- Verification engine: ${metadata.pipeline.verification}`,
    `- LLM provider: ${metadata.pipeline.llmProvider}`,
    `- LLM-assisted interpretation evaluated: ${metadata.pipeline.llmAssistedEvaluated}`,
    `- OCR enabled: ${metadata.pipeline.ocrEnabled}`,
    `- Input hash verification: ${metadata.hashVerification}`,
    '',
    '## Overall metrics',
    '',
    ...categoryMetricLines('Overall item-level verification', metrics.overall),
    '',
    '## Deterministic validation',
    '',
    ...categoryMetricLines('Deterministic findings', metrics.deterministicFindings),
    '',
    '## LLM-assisted interpretation',
    '',
    ...categoryMetricLines(
      'LLM-assisted checklist interpretations',
      metrics.llmAssistedInterpretations,
    ),
    '',
    '## Complete supplier packet',
    '',
    ...categoryMetricLines('Packet-level verification', metrics.completePacket),
    `- Packets with every labelled item matching ground truth: ${result.packets.filter((packet) => packet.exactPacketMatch).length}/${result.packets.length}`,
    `- Packets remaining advisory with a required human decision: ${result.packets.filter((packet) => packet.advisoryOnly && packet.humanDecisionRequired).length}/${result.packets.length}`,
    '',
    '## Metrics by verification category',
    '',
    '| Category | Support | TP | TN | FP | FN | Precision | Recall | F1 | Accuracy | Exact status |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...US05_CATEGORIES.map((category) => categoryRow(metrics.byCategory[category])),
    categoryRow(metrics.completePacket),
    '',
    '## Confusion matrices',
    '',
    'Rows are ground-truth statuses. Columns are predicted statuses.',
    '',
    '### Overall items',
    '',
    ...renderConfusionMatrix(metrics.overall.statusConfusionMatrix),
    '',
    '### Deterministic findings',
    '',
    ...renderConfusionMatrix(metrics.deterministicFindings.statusConfusionMatrix),
    '',
    '### Complete packets',
    '',
    ...renderConfusionMatrix(metrics.completePacket.statusConfusionMatrix),
    '',
    `## False-positive flags (${result.falsePositiveFlags.length})`,
    '',
    ...renderItemTable(result.falsePositiveFlags),
    `## Missed inconsistencies (${result.missedInconsistencies.length})`,
    '',
    ...renderItemTable(result.missedInconsistencies),
    `## Missing and ambiguous evidence handling (${result.ambiguousMatching.length})`,
    '',
    ...renderItemTable(result.ambiguousMatching),
    `## Unsupported findings treated as confirmed (${result.unsupportedConfirmedFindings.length})`,
    '',
    ...renderItemTable(result.unsupportedConfirmedFindings),
    '## Metric definitions',
    '',
    ...Object.entries(result.definitions).map(([key, definition]) => `- **${key}**: ${definition}`),
    '',
    '## Notes',
    '',
    '- Expired dates are scored as deterministic validation results from `rule.document_validity_dates`.',
    '- Company-name mismatches are scored against the labelled expected status, including FAIL and NEEDS_REVIEW.',
    '- Simulated alterations in category E are evaluation fixtures. They are not evidence of general fraud detection.',
    '- Checklist matching uses the live engine output. With the LLM disabled, checklist items are scored from deterministic extracted evidence and still require a human reviewer decision.',
    '',
  ];

  return `${lines.join('\n')}\n`;
}

export function formatMetric(metric: MetricFraction): string {
  if (!metric.applicable || metric.value == null) {
    return `n/a (${metric.numerator}/${metric.denominator})`;
  }
  return `${(metric.value * 100).toFixed(2)}% (${metric.numerator}/${metric.denominator})`;
}

export function formatRate(metric: MetricFraction): string {
  if (!metric.applicable || metric.value == null) {
    return 'n/a';
  }
  return `${(metric.value * 100).toFixed(2)}%`;
}

function categoryMetricLines(label: string, metrics: CategoryMetrics): string[] {
  return [
    `### ${label}`,
    '',
    `- Support: ${metrics.support}`,
    `- TP: ${metrics.confusion.tp}`,
    `- TN: ${metrics.confusion.tn}`,
    `- FP: ${metrics.confusion.fp}`,
    `- FN: ${metrics.confusion.fn}`,
    `- Precision: ${formatMetric(metrics.precision)}`,
    `- Recall: ${formatMetric(metrics.recall)}`,
    `- F1-score: ${formatRate(metrics.f1)}`,
    `- Accuracy: ${formatMetric(metrics.accuracy)}`,
    `- Exact status accuracy: ${formatMetric(metrics.exactStatusAccuracy)}`,
  ];
}

function categoryRow(metrics: CategoryMetrics): string {
  return `| ${metrics.category} | ${metrics.support} | ${metrics.confusion.tp} | ${metrics.confusion.tn} | ${metrics.confusion.fp} | ${metrics.confusion.fn} | ${formatMetric(metrics.precision)} | ${formatMetric(metrics.recall)} | ${formatRate(metrics.f1)} | ${formatMetric(metrics.accuracy)} | ${formatMetric(metrics.exactStatusAccuracy)} |`;
}

function renderConfusionMatrix(matrix: ConfusionMatrix): string[] {
  const header = `| Gold \\\\ Pred | ${US05_VERIFICATION_STATUSES.join(' | ')} |`;
  const divider = `| --- | ${US05_VERIFICATION_STATUSES.map(() => '---:').join(' | ')} |`;
  const rows = US05_VERIFICATION_STATUSES.map((gold) => {
    const values = US05_VERIFICATION_STATUSES.map((predicted) => matrix.counts[gold][predicted]);
    return `| ${gold} | ${values.join(' | ')} |`;
  });
  return [header, divider, ...rows];
}

function renderItemTable(items: ItemEvaluation[]): string[] {
  if (items.length === 0) {
    return ['None.', ''];
  }
  return [
    '| Scenario | Item | Category | Expected | Predicted | Track |',
    '| --- | --- | --- | --- | --- | --- |',
    ...items.map(
      (item) =>
        `| ${item.scenarioId} | ${item.itemId} | ${item.category} | ${item.expectedStatus} | ${item.predictedStatus} | ${item.track} |`,
    ),
    '',
  ];
}

function toItemCsv(items: ItemEvaluation[]): string {
  const headers = [
    'scenarioId',
    'scenarioCategory',
    'itemId',
    'itemKind',
    'category',
    'track',
    'expectedStatus',
    'predictedStatus',
    'exactStatusMatch',
    'binaryOutcome',
    'falsePositiveFlag',
    'missedInconsistency',
    'unsupportedConfirmed',
    'predictedOrigin',
  ];
  const rows = items.map((item) => [
    item.scenarioId,
    item.scenarioCategory,
    item.itemId,
    item.itemKind,
    item.category,
    item.track,
    item.expectedStatus,
    item.predictedStatus,
    String(item.exactStatusMatch),
    item.binaryOutcome,
    String(item.falsePositiveFlag),
    String(item.missedInconsistency),
    String(item.unsupportedConfirmed),
    item.predictedOrigin ?? '',
  ]);
  return toCsv(headers, rows);
}

function toPacketCsv(result: Us05EvaluationResult): string {
  const headers = [
    'scenarioId',
    'scenarioCategory',
    'title',
    'expectedPacketStatus',
    'predictedPacketStatus',
    'exactPacketMatch',
    'exactItemMatches',
    'itemCount',
    'binaryOutcome',
    'advisoryOnly',
    'humanDecisionRequired',
    'aiInterpretationCount',
  ];
  const rows = result.packets.map((packet) => [
    packet.scenarioId,
    packet.scenarioCategory,
    packet.title,
    packet.expectedPacketStatus,
    packet.predictedPacketStatus,
    String(packet.exactPacketMatch),
    String(packet.exactItemMatches),
    String(packet.itemCount),
    packet.binaryOutcome,
    String(packet.advisoryOnly),
    String(packet.humanDecisionRequired),
    String(packet.aiInterpretationCount),
  ]);
  return toCsv(headers, rows);
}

function toCsv(headers: string[], rows: string[][]): string {
  return `${[headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n')}\n`;
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
