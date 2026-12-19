import fs from 'node:fs/promises';
import path from 'node:path';
import type { PromptOptimizationResult } from './types';

export function defaultPromptOptimizationOutputRoot(): string {
  return path.resolve(
    __dirname,
    '../../../../datasets/phase4-synthetic/evaluation-results/prompt-optimization',
  );
}

export async function writePromptOptimizationReports(
  result: PromptOptimizationResult,
  outputDir: string,
): Promise<{ outputDir: string }> {
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(path.join(outputDir, 'metrics.json'), `${JSON.stringify(result, null, 2)}\n`);
  await fs.writeFile(path.join(outputDir, 'comparison.csv'), toCsv(result));
  await fs.writeFile(path.join(outputDir, 'summary.md'), formatPromptOptimizationSummary(result));
  return { outputDir };
}

export function formatPromptOptimizationSummary(result: PromptOptimizationResult): string {
  const lines = [
    '# Prompt optimization experiment',
    '',
    result.metadata.disclaimer,
    '',
    `- Generated at: ${result.metadata.generatedAt}`,
    `- Dataset version: ${result.metadata.datasetVersion}`,
    `- Seed: ${result.metadata.seed}`,
    `- LLM provider: ${result.metadata.llmProvider}`,
    `- Model: ${result.metadata.model}`,
    `- Model configuration held constant: ${result.metadata.modelConfigConstant ? 'yes' : 'no'}`,
    `- Same synthetic test cases: ${result.metadata.sameTestCases ? 'yes' : 'no'}`,
    result.metadata.llmProvider === 'disabled'
      ? '- Limitation: LLM provider was disabled, so prompt text differences were not executed. Retrieval settings still followed each configuration. Scores below are measured live pipeline outputs, not invented prompt effects.'
      : '- Prompt versions were executed through the configured LLM for each configuration.',
    '',
    '## Comparison table',
    '',
    '| Metric | A: Baseline | B: Few-shot | C: Optimized |',
    '| --- | --- | --- | --- |',
    ...result.comparisonTable.map(
      (row) => `| ${row.metric} | ${row.A} | ${row.B} | ${row.C} |`,
    ),
    '',
    '## Configuration differences',
    '',
    '| Setting | A | B | C |',
    '| --- | --- | --- | --- |',
    ...result.configurationDifferences.map(
      (row) => `| ${row.setting} | ${row.A} | ${row.B} | ${row.C} |`,
    ),
    '',
    '## Strengths and weaknesses',
    '',
  ];

  for (const id of ['A', 'B', 'C'] as const) {
    const item = result.strengthsAndWeaknesses[id];
    lines.push(`### Configuration ${id}`);
    lines.push('');
    lines.push('Strengths:');
    for (const strength of item.strengths) lines.push(`- ${strength}`);
    lines.push('');
    lines.push('Weaknesses:');
    for (const weakness of item.weaknesses) lines.push(`- ${weakness}`);
    lines.push('');
  }

  lines.push('## Selected configuration');
  lines.push('');
  lines.push(
    `Selected: ${result.selection.selectedId} (${result.selection.selectedName}). ${result.selection.rationale}`,
  );
  lines.push(result.selection.tieBreak);
  lines.push('');
  lines.push(
    'Re-run `npm run eval:prompt-optimization` from `backend/` against the same synthetic dataset. Scores are measured from live outputs and are not hardcoded.',
  );
  lines.push('');
  return lines.join('\n');
}

function toCsv(result: PromptOptimizationResult): string {
  const header = 'metric,A,B,C';
  const rows = result.comparisonTable.map(
    (row) => `${csv(row.metric)},${csv(row.A)},${csv(row.B)},${csv(row.C)}`,
  );
  return `${[header, ...rows].join('\n')}\n`;
}

function csv(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}
