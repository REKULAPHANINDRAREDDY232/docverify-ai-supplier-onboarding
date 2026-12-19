import type { PromptConfigurationId } from '../../prompts/configurations';
import type { ConfigurationRunResult, SelectionResult } from './types';

const PRIMARY_METRICS = [
  'extractionAccuracy',
  'classificationAccuracy',
  'verificationF1',
  'retrievalRecallAtK',
  'faithfulness',
] as const;

export function configurationScore(result: ConfigurationRunResult): number | null {
  const values = PRIMARY_METRICS.map((key) => result.metrics[key].value).filter(
    (value): value is number => value != null,
  );
  if (values.length === 0) {
    return null;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function selectBestConfiguration(results: ConfigurationRunResult[]): SelectionResult {
  const scores = {
    A: null,
    B: null,
    C: null,
  } as Record<PromptConfigurationId, number | null>;

  for (const result of results) {
    scores[result.configuration.id] = configurationScore(result);
  }

  const ranked = [...results].sort((left, right) => {
    const leftScore = scores[left.configuration.id];
    const rightScore = scores[right.configuration.id];
    if (leftScore == null && rightScore == null) return 0;
    if (leftScore == null) return 1;
    if (rightScore == null) return -1;
    if (rightScore !== leftScore) return rightScore - leftScore;
    const leftTime = left.metrics.processingTimeMs.value ?? Number.POSITIVE_INFINITY;
    const rightTime = right.metrics.processingTimeMs.value ?? Number.POSITIVE_INFINITY;
    const faster = Math.min(leftTime, rightTime);
    const slower = Math.max(leftTime, rightTime);
    const materialTimeGap = slower > 0 && (slower - faster) / slower >= 0.05;
    if (materialTimeGap && leftTime !== rightTime) return leftTime - rightTime;
    return left.configuration.id.localeCompare(right.configuration.id);
  });

  const winner = ranked[0];
  const winnerScore = winner ? scores[winner.configuration.id] : null;
  const tied = ranked.filter((result) => scores[result.configuration.id] === winnerScore);
  const tieBreak =
    tied.length > 1
      ? 'Primary metric scores tied. A processing-time difference was used only when it was at least 5%; otherwise the earlier baseline configuration was retained.'
      : 'Selected the configuration with the highest mean of extraction accuracy, classification accuracy, verification F1, retrieval Recall@K, and faithfulness.';

  return {
    selectedId: winner?.configuration.id ?? 'A',
    selectedName: winner?.configuration.name ?? 'Baseline',
    rationale:
      winnerScore == null
        ? 'No applicable primary metrics were available, so the baseline configuration remains selected.'
        : `${winner?.configuration.name ?? 'Baseline'} scored ${formatScore(winnerScore)} on the measured primary metrics.`,
    scores,
    tieBreak,
  };
}

function formatScore(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

export function describeStrengthsAndWeaknesses(
  results: ConfigurationRunResult[],
): Record<PromptConfigurationId, { strengths: string[]; weaknesses: string[] }> {
  const byId = Object.fromEntries(results.map((result) => [result.configuration.id, result])) as Record<
    PromptConfigurationId,
    ConfigurationRunResult
  >;

  return {
    A: compareAgainstOthers(byId.A, results),
    B: compareAgainstOthers(byId.B, results),
    C: compareAgainstOthers(byId.C, results),
  };
}

function compareAgainstOthers(
  current: ConfigurationRunResult,
  results: ConfigurationRunResult[],
): { strengths: string[]; weaknesses: string[] } {
  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const others = results.filter((result) => result.configuration.id !== current.configuration.id);

  for (const metric of PRIMARY_METRICS) {
    const currentValue = current.metrics[metric].value;
    if (currentValue == null) {
      weaknesses.push(`${metric} was not applicable in this run.`);
      continue;
    }
    const otherValues = others
      .map((result) => result.metrics[metric].value)
      .filter((value): value is number => value != null);
    if (otherValues.length === 0) continue;
    const bestOther = Math.max(...otherValues);
    const worstOther = Math.min(...otherValues);
    if (currentValue > bestOther) {
      strengths.push(`${metric} was highest at ${current.metrics[metric].display}.`);
    } else if (currentValue < worstOther) {
      weaknesses.push(`${metric} was lowest at ${current.metrics[metric].display}.`);
    } else if (otherValues.every((value) => value === currentValue)) {
      strengths.push(
        `${metric} matched the other configurations at ${current.metrics[metric].display}, so this metric did not distinguish the configuration.`,
      );
    }
  }

  const currentTime = current.metrics.processingTimeMs.value;
  const otherTimes = others
    .map((result) => result.metrics.processingTimeMs.value)
    .filter((value): value is number => value != null);
  if (currentTime != null && otherTimes.length > 0) {
    if (currentTime < Math.min(...otherTimes)) {
      strengths.push(`Processing time was lowest at ${current.metrics.processingTimeMs.display}.`);
    } else if (currentTime > Math.max(...otherTimes)) {
      weaknesses.push(`Processing time was highest at ${current.metrics.processingTimeMs.display}.`);
    }
  }

  if (!current.metrics.cost.available) {
    weaknesses.push('Provider cost was unavailable for this configuration.');
  }
  if (!current.llmInvoked) {
    weaknesses.push(
      'LLM prompt text was not invoked because the provider was disabled; extraction and classification used the live deterministic pipeline.',
    );
  }
  if (current.configuration.id === 'A') {
    strengths.push(
      'Baseline remains the live default prompt set: zero-shot instructions, the existing structured schema, and current retrieval settings.',
    );
  }
  if (current.configuration.fewShotExamples) {
    strengths.push(
      'Few-shot examples are preserved as separately versioned prompts and keep the baseline output schema and retrieval settings.',
    );
    weaknesses.push(
      'Few-shot examples increase prompt length and can only change extraction, classification, verification, or Q&A outputs when the LLM is invoked.',
    );
  }
  if (current.configuration.id === 'C') {
    strengths.push(
      'Optimized prompts add explicit evidence requirements, missing-information handling, and stricter output validation.',
    );
    const recallValues = results
      .map((result) => result.metrics.retrievalRecallAtK.value)
      .filter((value): value is number => value != null);
    const currentRecall = current.metrics.retrievalRecallAtK.value;
    if (
      currentRecall != null &&
      recallValues.length > 0 &&
      recallValues.every((value) => value === currentRecall)
    ) {
      weaknesses.push(
        `Tuned retrieval (chunk size ${current.configuration.retrieval.chunkSize}, top-K ${current.configuration.retrieval.topK}) did not change measured Recall@K on this dataset.`,
      );
    }
  }

  return { strengths, weaknesses };
}
