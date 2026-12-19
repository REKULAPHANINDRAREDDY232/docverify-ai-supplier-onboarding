import {
  US05_CATEGORIES,
  US05_VERIFICATION_STATUSES,
  isAmbiguousOrMissingStatus,
  isIssueStatus,
  type Us05Category,
  type Us05VerificationStatus,
} from './categories';
import type {
  BinaryConfusionCounts,
  CategoryMetrics,
  ConfusionMatrix,
  ItemEvaluation,
  MetricFraction,
  PacketEvaluation,
  Us05Metrics,
} from './types';

export const US05_METRIC_DEFINITIONS: Record<string, string> = {
  positiveClass:
    'A verification issue is a FAIL, MISSING, or NEEDS_REVIEW status. PASS and NOT_APPLICABLE are treated as no-issue outcomes.',
  precision:
    'TP / (TP + FP). A false positive is a predicted issue when ground truth is PASS or NOT_APPLICABLE.',
  recall:
    'TP / (TP + FN). A false negative is a ground-truth issue that was predicted as PASS or NOT_APPLICABLE.',
  f1: '2 × (Precision × Recall) / (Precision + Recall).',
  accuracy: '(TP + TN) / (TP + TN + FP + FN) for the binary issue decision.',
  exactStatusAccuracy:
    'Share of items whose predicted status exactly equals the ground-truth status, including NEEDS_REVIEW versus FAIL.',
  falsePositiveFlag:
    'Ground truth is PASS or NOT_APPLICABLE, but the system raised FAIL, MISSING, or NEEDS_REVIEW.',
  missedInconsistency: 'Ground truth is FAIL, but the system did not return FAIL.',
  unsupportedConfirmed:
    'Ground truth is not PASS, but the system returned PASS, treating missing, failed, or ambiguous evidence as confirmed.',
  zeroDenominator:
    'If a denominator is zero, the metric value is null and marked not applicable rather than coerced to 0 or 1.',
};

export function metricFraction(numerator: number, denominator: number): MetricFraction {
  if (denominator <= 0) {
    return { numerator, denominator, value: null, applicable: false };
  }
  return { numerator, denominator, value: numerator / denominator, applicable: true };
}

export function safeDivide(numerator: number, denominator: number): MetricFraction {
  return metricFraction(numerator, denominator);
}

export function f1Score(precision: MetricFraction, recall: MetricFraction): MetricFraction {
  if (
    !precision.applicable ||
    !recall.applicable ||
    precision.value == null ||
    recall.value == null
  ) {
    return { numerator: 0, denominator: 0, value: null, applicable: false };
  }
  const denominator = precision.value + recall.value;
  if (denominator === 0) {
    return { numerator: 0, denominator: 0, value: 0, applicable: true };
  }
  return {
    numerator: 2 * precision.value * recall.value,
    denominator,
    value: (2 * precision.value * recall.value) / denominator,
    applicable: true,
  };
}

export function emptyConfusionMatrix(): ConfusionMatrix {
  const counts = {} as ConfusionMatrix['counts'];
  for (const gold of US05_VERIFICATION_STATUSES) {
    counts[gold] = {} as Record<Us05VerificationStatus, number>;
    for (const predicted of US05_VERIFICATION_STATUSES) {
      counts[gold][predicted] = 0;
    }
  }
  return { labels: [...US05_VERIFICATION_STATUSES], counts };
}

export function binaryOutcome(
  expectedIssue: boolean,
  predictedIssue: boolean,
): ItemEvaluation['binaryOutcome'] {
  if (expectedIssue && predictedIssue) return 'TP';
  if (!expectedIssue && !predictedIssue) return 'TN';
  if (!expectedIssue && predictedIssue) return 'FP';
  return 'FN';
}

export function calculateCategoryMetrics(
  category: string,
  items: Array<
    Pick<
      ItemEvaluation,
      | 'expectedStatus'
      | 'predictedStatus'
      | 'exactStatusMatch'
      | 'falsePositiveFlag'
      | 'missedInconsistency'
      | 'missedIssue'
      | 'unsupportedConfirmed'
      | 'binaryOutcome'
    >
  >,
): CategoryMetrics {
  const confusion: BinaryConfusionCounts = { tp: 0, tn: 0, fp: 0, fn: 0 };
  const statusConfusionMatrix = emptyConfusionMatrix();

  for (const item of items) {
    confusion[item.binaryOutcome.toLowerCase() as keyof BinaryConfusionCounts] += 1;
    statusConfusionMatrix.counts[item.expectedStatus][item.predictedStatus] += 1;
  }

  const precision = safeDivide(confusion.tp, confusion.tp + confusion.fp);
  const recall = safeDivide(confusion.tp, confusion.tp + confusion.fn);
  const total = confusion.tp + confusion.tn + confusion.fp + confusion.fn;

  return {
    category,
    support: items.length,
    exactStatusAccuracy: metricFraction(
      items.filter((item) => item.exactStatusMatch).length,
      items.length,
    ),
    confusion,
    precision,
    recall,
    f1: f1Score(precision, recall),
    accuracy: metricFraction(confusion.tp + confusion.tn, total),
    statusConfusionMatrix,
    falsePositiveFlags: items.filter((item) => item.falsePositiveFlag).length,
    missedInconsistencies: items.filter((item) => item.missedInconsistency).length,
    missedIssues: items.filter((item) => item.missedIssue).length,
    unsupportedConfirmed: items.filter((item) => item.unsupportedConfirmed).length,
  };
}

export function calculateUs05Metrics(
  items: ItemEvaluation[],
  packets: PacketEvaluation[],
): Us05Metrics {
  const byCategory = {} as Record<Us05Category, CategoryMetrics>;
  for (const category of US05_CATEGORIES) {
    const categoryItems =
      category === 'missing_and_ambiguous_evidence'
        ? items.filter((item) => item.ambiguousOrMissingGold)
        : items.filter((item) => item.category === category);
    byCategory[category] = calculateCategoryMetrics(category, categoryItems);
  }

  const packetItems: ItemEvaluation[] = packets.map((packet) => ({
    scenarioId: packet.scenarioId,
    scenarioCategory: packet.scenarioCategory,
    itemId: packet.scenarioId,
    itemKind: 'packet',
    category: 'complete_packet',
    track: 'PACKET',
    expectedStatus: packet.expectedPacketStatus,
    predictedStatus: packet.predictedPacketStatus,
    expectedOrigin: null,
    predictedOrigin: null,
    exactStatusMatch: packet.exactPacketMatch,
    expectedIssue: isIssueStatus(packet.expectedPacketStatus),
    predictedIssue: isIssueStatus(packet.predictedPacketStatus),
    binaryOutcome: packet.binaryOutcome,
    falsePositiveFlag: packet.falsePositiveFlag,
    missedInconsistency: packet.missedInconsistency,
    missedIssue:
      isIssueStatus(packet.expectedPacketStatus) && !isIssueStatus(packet.predictedPacketStatus),
    ambiguousOrMissingGold: isAmbiguousOrMissingStatus(packet.expectedPacketStatus),
    ambiguousHandlingCorrect: null,
    unsupportedConfirmed:
      packet.expectedPacketStatus !== 'PASS' && packet.predictedPacketStatus === 'PASS',
    originMismatch: false,
    explanation: null,
    predictedExplanation: null,
  }));

  return {
    byCategory,
    deterministicFindings: calculateCategoryMetrics(
      'deterministic_findings',
      items.filter((item) => item.track === 'DETERMINISTIC_RULE' && item.itemKind === 'finding'),
    ),
    llmAssistedInterpretations: calculateCategoryMetrics(
      'llm_assisted_interpretations',
      items.filter((item) => item.track === 'AI_INTERPRETATION'),
    ),
    completePacket: calculateCategoryMetrics('complete_packet', packetItems),
    overall: calculateCategoryMetrics('overall', items),
  };
}

export function packetStatusFromItems(statuses: Us05VerificationStatus[]): Us05VerificationStatus {
  if (statuses.includes('FAIL')) return 'FAIL';
  if (statuses.includes('MISSING')) return 'MISSING';
  if (statuses.includes('NEEDS_REVIEW')) return 'NEEDS_REVIEW';
  if (statuses.length > 0 && statuses.every((status) => status === 'NOT_APPLICABLE')) {
    return 'NOT_APPLICABLE';
  }
  return 'PASS';
}
