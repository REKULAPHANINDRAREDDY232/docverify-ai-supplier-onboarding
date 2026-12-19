import fs from 'node:fs/promises';
import path from 'node:path';
import type { FieldEvaluation, MetricFraction, Us04EvaluationResult } from './types';

export interface WrittenReportPaths {
  outputDir: string;
  metricsJson: string;
  documentResultsJson: string;
  fieldResultsJson: string;
  documentResultsCsv: string;
  fieldResultsCsv: string;
  summaryMarkdown: string;
}

export async function writeUs04Reports(
  result: Us04EvaluationResult,
  outputDir: string,
): Promise<WrittenReportPaths> {
  const resolvedDir = path.resolve(outputDir);
  await fs.mkdir(resolvedDir, { recursive: true });

  const paths: WrittenReportPaths = {
    outputDir: resolvedDir,
    metricsJson: path.join(resolvedDir, 'metrics.json'),
    documentResultsJson: path.join(resolvedDir, 'document-results.json'),
    fieldResultsJson: path.join(resolvedDir, 'field-results.json'),
    documentResultsCsv: path.join(resolvedDir, 'document-results.csv'),
    fieldResultsCsv: path.join(resolvedDir, 'field-results.csv'),
    summaryMarkdown: path.join(resolvedDir, 'summary.md'),
  };

  await Promise.all([
    fs.writeFile(
      paths.metricsJson,
      `${JSON.stringify(
        {
          metadata: result.metadata,
          definitions: result.definitions,
          metrics: result.metrics,
        },
        null,
        2,
      )}\n`,
      'utf8',
    ),
    fs.writeFile(
      paths.documentResultsJson,
      `${JSON.stringify(
        result.documents.map((document) => document.classification),
        null,
        2,
      )}\n`,
      'utf8',
    ),
    fs.writeFile(
      paths.fieldResultsJson,
      `${JSON.stringify(
        result.documents.flatMap((document) => document.fields),
        null,
        2,
      )}\n`,
      'utf8',
    ),
    fs.writeFile(paths.documentResultsCsv, toDocumentCsv(result), 'utf8'),
    fs.writeFile(paths.fieldResultsCsv, toFieldCsv(result), 'utf8'),
    fs.writeFile(paths.summaryMarkdown, formatUs04Summary(result), 'utf8'),
  ]);

  return paths;
}

export function formatUs04Summary(result: Us04EvaluationResult): string {
  const { metadata, metrics } = result;
  const fields = result.documents.flatMap((document) => document.fields);
  const incorrectClassifications = result.documents
    .map((document) => document.classification)
    .filter((item) => !item.correct);
  const incorrectFields = fields.filter((field) => field.outcome === 'INCORRECT');
  const partialFields = fields.filter((field) => field.outcome === 'PARTIAL');

  const lines: string[] = [
    '# US-04 evaluation summary',
    '',
    'Document classification and structured supplier field extraction were scored against the Phase 4 synthetic labelled dataset. Scores below were calculated from live system output. They were not hardcoded.',
    '',
    metadata.disclaimer,
    '',
    '## Run metadata',
    '',
    `- Generated at: ${metadata.generatedAt}`,
    `- Dataset version: ${metadata.datasetVersion}`,
    `- Dataset seed: ${metadata.seed}`,
    `- Reference date: ${metadata.referenceDate}`,
    `- Documents evaluated: ${metadata.documentCount}`,
    `- Fields evaluated: ${metadata.fieldEvaluationCount}`,
    `- Pipeline: ${metadata.pipeline.parser} → ${metadata.pipeline.classifier} → ${metadata.pipeline.extractor}`,
    `- LLM provider: ${metadata.pipeline.llmProvider}`,
    `- OCR enabled: ${metadata.pipeline.ocrEnabled}`,
    `- OCR provider: ${metadata.pipeline.ocrProvider}`,
    `- Input hash verification: ${metadata.hashVerification}`,
    '',
    '## Overall metrics',
    '',
    metricLine('Classification accuracy', metrics.classificationAccuracy),
    metricLine('Field-level exact-match accuracy', metrics.fieldExactMatchAccuracy),
    metricLine('Field-level precision', metrics.fieldPrecision),
    metricLine('Field-level recall', metrics.fieldRecall),
    metricLine('Overall extraction accuracy', metrics.overallExtractionAccuracy),
    metricLine('Missing-field detection rate', metrics.missingFieldDetectionRate),
    metricLine('Uncertainty identification rate', metrics.uncertaintyIdentificationRate),
    metricLine('Uncertainty exact-status rate', metrics.uncertaintyExactStatusRate),
    '',
    '## Classification by document type',
    '',
    '| Document type | Support | Correct | Accuracy |',
    '| --- | ---: | ---: | ---: |',
    ...metrics.classificationByDocumentType.map(
      (row) =>
        `| ${row.documentType} | ${row.support} | ${row.correct} | ${formatMetric(row.accuracy)} |`,
    ),
    '',
    '## Field-level breakdown',
    '',
    '| Field | Gold extracted | Exact match | Precision | Recall | Missing detection | Uncertainty ID | Correct | Partial | Incorrect |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...metrics.fieldBreakdown.map(
      (row) =>
        `| ${row.fieldKey} | ${row.supportExtracted} | ${formatMetric(row.exactMatch)} | ${formatMetric(row.precision)} | ${formatMetric(row.recall)} | ${formatMetric(row.missingFieldDetection)} | ${formatMetric(row.uncertaintyIdentification)} | ${row.correct} | ${row.partial} | ${row.incorrect} |`,
    ),
    '',
    '## Outcome counts',
    '',
    `- Correct field results: ${metrics.outcomeCounts.correct}`,
    `- Partially correct field results: ${metrics.outcomeCounts.partial}`,
    `- Incorrect field results: ${metrics.outcomeCounts.incorrect}`,
    `- Missing values counted as correct extractions: ${metrics.missingValuesCountedAsCorrectExtractions}`,
    '',
    '## Metric definitions',
    '',
    ...Object.entries(result.definitions).map(([key, definition]) => `- **${key}**: ${definition}`),
    '',
    '## Normalization policy',
    '',
    '- Dates are compared after ISO normalization when the value is a valid calendar date. Invalid dates such as `2026-99-99` keep the raw label.',
    '- Insurance coverage amounts are compared after currency normalization, for example `USD 2,000,000` and `USD 2000000.00`.',
    '- Registration numbers ignore separators and letter case.',
    '- Legal names, trading names, and bank account holder names use the same company-name normalization as verification.',
    '- Unrelated free text is not fuzzy-matched into a correct extraction.',
    '',
    `## Incorrect classifications (${incorrectClassifications.length})`,
    '',
  ];

  if (incorrectClassifications.length === 0) {
    lines.push('None.', '');
  } else {
    lines.push(
      '| Scenario | Document | Expected | Predicted | Error |',
      '| --- | --- | --- | --- | --- |',
      ...incorrectClassifications.map(
        (item) =>
          `| ${item.scenarioId} | ${item.documentId} | ${item.expectedClassification} | ${item.predictedClassification} | ${item.error ?? ''} |`,
      ),
      '',
    );
  }

  lines.push(`## Partially correct extractions (${partialFields.length})`, '');
  lines.push(...renderFieldTable(partialFields));
  lines.push(`## Incorrect or missed extractions (${incorrectFields.length})`, '');
  lines.push(...renderFieldTable(incorrectFields));
  lines.push(
    '## Reproducibility',
    '',
    'Re-run `npm run eval:us04` from `backend/` against the same generated dataset and pipeline settings. Digital PDF results should be stable. OCR-backed PNG/JPEG results can vary with Tesseract language data and image rendering.',
    '',
  );

  return `${lines.join('\n')}\n`;
}

export function formatMetric(metric: MetricFraction): string {
  if (!metric.applicable || metric.value == null) {
    return `n/a (${metric.numerator}/${metric.denominator})`;
  }
  return `${(metric.value * 100).toFixed(2)}% (${metric.numerator}/${metric.denominator})`;
}

function metricLine(label: string, metric: MetricFraction): string {
  return `- ${label}: ${formatMetric(metric)}`;
}

function renderFieldTable(fields: FieldEvaluation[]): string[] {
  if (fields.length === 0) {
    return ['None.', ''];
  }

  return [
    '| Scenario | Document | Field | Expected status | Predicted status | Expected value | Predicted value | Notes |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...fields.map(
      (field) =>
        `| ${field.scenarioId} | ${field.documentId} | ${field.fieldKey} | ${field.expectedStatus} | ${field.predictedStatus} | ${escapeCell(field.expectedValue)} | ${escapeCell(field.predictedValue)} | ${escapeCell(field.notes.join(' '))} |`,
    ),
    '',
  ];
}

function toDocumentCsv(result: Us04EvaluationResult): string {
  const headers = [
    'scenarioId',
    'category',
    'documentId',
    'filename',
    'mimeType',
    'expectedClassification',
    'predictedClassification',
    'correct',
    'isAmbiguous',
    'ocrUsed',
    'extractionMethod',
    'error',
    'parseWarnings',
  ];
  const rows = result.documents.map((document) => {
    const item = document.classification;
    return [
      item.scenarioId,
      item.category,
      item.documentId,
      item.filename,
      item.mimeType,
      item.expectedClassification,
      item.predictedClassification,
      String(item.correct),
      String(item.isAmbiguous),
      String(item.ocrUsed),
      item.extractionMethod ?? '',
      item.error ?? '',
      item.parseWarnings.join(' | '),
    ];
  });
  return toCsv(headers, rows);
}

function toFieldCsv(result: Us04EvaluationResult): string {
  const headers = [
    'scenarioId',
    'category',
    'documentId',
    'filename',
    'fieldKey',
    'expectedStatus',
    'predictedStatus',
    'expectedValue',
    'predictedValue',
    'expectedComparisonValue',
    'predictedComparisonValue',
    'exactMatch',
    'valueMatch',
    'statusMatch',
    'outcome',
    'missingFieldDetected',
    'uncertaintyIdentified',
    'notes',
  ];
  const rows = result.documents.flatMap((document) =>
    document.fields.map((field) => [
      field.scenarioId,
      field.category,
      field.documentId,
      field.filename,
      field.fieldKey,
      field.expectedStatus,
      field.predictedStatus,
      field.expectedValue ?? '',
      field.predictedValue ?? '',
      field.expectedComparisonValue ?? '',
      field.predictedComparisonValue ?? '',
      String(field.exactMatch),
      String(field.valueMatch),
      String(field.statusMatch),
      field.outcome,
      field.missingFieldDetected == null ? '' : String(field.missingFieldDetected),
      field.uncertaintyIdentified == null ? '' : String(field.uncertaintyIdentified),
      field.notes.join(' | '),
    ]),
  );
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

function escapeCell(value: string | null): string {
  return (value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
