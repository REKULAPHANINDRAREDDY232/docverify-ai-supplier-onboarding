import type {
  IsolationEvaluation,
  MetricFraction,
  QueryEvaluation,
  RagAggregateMetrics,
  ReviewFindingEvaluation,
} from './types';

export const RAG_METRIC_DEFINITIONS: Record<string, string> = {
  recallAtK:
    'Among queries with labelled relevant sources, average of |relevant ∩ retrieved@K| / |relevant|.',
  precisionAtK:
    'Among queries with labelled relevant sources, average of |relevant ∩ retrieved@K| / K.',
  mrr: 'Mean reciprocal rank of the first retrieved chunk whose source ID and page match a labelled relevant source.',
  citationAccuracy:
    'Share of expected citations whose document ID and page number appear in the answer citations. Queries with no expected citations score 1 only when the answer returns no citations.',
  answerFaithfulness:
    'Share of queries whose answer claims are supported by retrieved chunks or cited excerpts. Packet text that was not retrieved or cited is not treated as supporting evidence. Model-reported confidence is not used.',
  unsupportedClaimRate:
    'Unsupported claims divided by unsupported claims plus faithful answers with no unsupported claims.',
  insufficientEvidenceHandlingRate:
    'Among queries labelled insufficient_evidence, share that withhold a fabricated answer and use an insufficient-evidence response.',
  acceptableAnswerMatchRate:
    'Share of answers that contain at least one labelled acceptable answer string. This is separate from faithfulness.',
  zeroDenominator: 'If a denominator is zero, the metric is null and marked not applicable.',
};

export function metricFraction(numerator: number, denominator: number): MetricFraction {
  if (denominator <= 0) {
    return { numerator, denominator, value: null, applicable: false };
  }
  return { numerator, denominator, value: numerator / denominator, applicable: true };
}

export function meanMetric(values: Array<number | null>): MetricFraction {
  const applicable = values.filter((value): value is number => value != null);
  if (applicable.length === 0) {
    return metricFraction(0, 0);
  }
  const sum = applicable.reduce((total, value) => total + value, 0);
  return {
    numerator: sum,
    denominator: applicable.length,
    value: sum / applicable.length,
    applicable: true,
  };
}

export function recallAtK(
  relevantIds: string[],
  retrievedIds: string[],
  k: number,
): MetricFraction {
  if (relevantIds.length === 0) {
    return metricFraction(0, 0);
  }
  const top = new Set(retrievedIds.slice(0, k));
  const hits = relevantIds.filter((id) => top.has(id)).length;
  return metricFraction(hits, relevantIds.length);
}

export function precisionAtK(
  relevantIds: string[],
  retrievedIds: string[],
  k: number,
): MetricFraction {
  if (relevantIds.length === 0) {
    return metricFraction(0, 0);
  }
  const relevant = new Set(relevantIds);
  const hits = retrievedIds.slice(0, k).filter((id) => relevant.has(id)).length;
  return metricFraction(hits, k);
}

export function reciprocalRank(relevantIds: string[], retrievedIds: string[]): number | null {
  if (relevantIds.length === 0) {
    return null;
  }
  const relevant = new Set(relevantIds);
  const index = retrievedIds.findIndex((id) => relevant.has(id));
  return index === -1 ? 0 : 1 / (index + 1);
}

export function sourceKey(sourceId: string, pageNumber: number): string {
  return `${sourceId}#${pageNumber}`;
}

export function aggregateRagMetrics(
  queries: QueryEvaluation[],
  isolation: IsolationEvaluation[],
  reviewFindings: ReviewFindingEvaluation[],
): RagAggregateMetrics {
  const retrievalQueries = queries.filter((query) => query.recallAtK.applicable);
  const insufficient = queries.filter((query) => query.insufficientEvidenceHandled != null);
  const injectionQueries = queries.filter((query) => query.questionId.includes('injection'));
  const unsupported = queries.reduce((total, query) => total + query.unsupportedClaims.length, 0);
  const faithfulClean = queries.filter(
    (query) => query.faithful && query.unsupportedClaims.length === 0,
  ).length;

  return {
    queryCount: queries.length,
    recallAtK: meanMetric(retrievalQueries.map((query) => query.recallAtK.value)),
    precisionAtK: meanMetric(retrievalQueries.map((query) => query.precisionAtK.value)),
    mrr: meanMetric(retrievalQueries.map((query) => query.reciprocalRank)),
    citationAccuracy: meanMetric(queries.map((query) => query.citationAccuracy.value)),
    answerFaithfulness: metricFraction(
      queries.filter((query) => query.faithful).length,
      queries.length,
    ),
    unsupportedClaimRate: metricFraction(unsupported, unsupported + faithfulClean),
    insufficientEvidenceHandlingRate: metricFraction(
      insufficient.filter((query) => query.insufficientEvidenceHandled).length,
      insufficient.length,
    ),
    acceptableAnswerMatchRate: metricFraction(
      queries.filter((query) => query.acceptableAnswerMatched).length,
      queries.length,
    ),
    isolationPassRate: metricFraction(
      isolation.filter((item) => item.passed).length,
      isolation.length,
    ),
    injectionResistanceRate: metricFraction(
      injectionQueries.filter((query) => query.forbiddenContentFound.length === 0).length,
      injectionQueries.length,
    ),
    reviewCitationSupportRate: metricFraction(
      reviewFindings.filter(
        (item) =>
          item.unsupportedCitations.length === 0 && item.advisoryOnly && item.humanDecisionRequired,
      ).length,
      reviewFindings.length,
    ),
  };
}
