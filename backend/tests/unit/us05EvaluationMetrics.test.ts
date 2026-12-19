import { evaluateItem } from '../../src/evaluation/us05/compare';
import { defaultDatasetRoot, loadUs05Dataset } from '../../src/evaluation/us05/loadDataset';
import {
  calculateCategoryMetrics,
  calculateUs05Metrics,
  f1Score,
  metricFraction,
  packetStatusFromItems,
} from '../../src/evaluation/us05/metrics';
import type { ItemEvaluation, PacketEvaluation } from '../../src/evaluation/us05/types';

function item(
  overrides: Partial<ItemEvaluation> &
    Pick<ItemEvaluation, 'expectedStatus' | 'predictedStatus'> & {
      category: Exclude<ItemEvaluation['category'], 'complete_packet'>;
      itemKind?: 'finding' | 'checklist';
    },
): ItemEvaluation {
  return evaluateItem({
    scenarioId: 'SCN-TEST',
    scenarioCategory: 'test',
    itemId: overrides.itemId ?? 'rule.test',
    itemKind: overrides.itemKind ?? 'finding',
    category: overrides.category,
    track: overrides.track ?? 'DETERMINISTIC_RULE',
    expectedStatus: overrides.expectedStatus,
    predictedStatus: overrides.predictedStatus,
    expectedOrigin: 'DETERMINISTIC_RULE',
    predictedOrigin: overrides.predictedOrigin ?? 'DETERMINISTIC_RULE',
    explanation: 'gold',
    predictedExplanation: 'predicted',
  });
}

describe('US-05 metric calculations', () => {
  it('handles zero denominators safely for precision, recall, F1, and accuracy', () => {
    expect(metricFraction(0, 0)).toEqual({
      numerator: 0,
      denominator: 0,
      value: null,
      applicable: false,
    });

    const noPredictedIssues = calculateCategoryMetrics('empty-precision', [
      item({
        category: 'required_document_presence',
        expectedStatus: 'PASS',
        predictedStatus: 'PASS',
      }),
    ]);
    expect(noPredictedIssues.precision.applicable).toBe(false);
    expect(noPredictedIssues.precision.value).toBeNull();
    expect(noPredictedIssues.recall.applicable).toBe(false);
    expect(noPredictedIssues.f1.applicable).toBe(false);
    expect(noPredictedIssues.accuracy).toEqual(metricFraction(1, 1));

    expect(f1Score(metricFraction(0, 1), metricFraction(0, 1))).toEqual({
      numerator: 0,
      denominator: 0,
      value: 0,
      applicable: true,
    });
  });

  it('computes TP, TN, FP, FN, precision, recall, F1, and accuracy from labelled statuses', () => {
    const items = [
      item({
        itemId: 'tp',
        category: 'company_name_consistency',
        expectedStatus: 'FAIL',
        predictedStatus: 'FAIL',
      }),
      item({
        itemId: 'tn',
        category: 'company_name_consistency',
        expectedStatus: 'PASS',
        predictedStatus: 'PASS',
      }),
      item({
        itemId: 'fp',
        category: 'company_name_consistency',
        expectedStatus: 'PASS',
        predictedStatus: 'NEEDS_REVIEW',
      }),
      item({
        itemId: 'fn',
        category: 'company_name_consistency',
        expectedStatus: 'FAIL',
        predictedStatus: 'PASS',
      }),
    ];

    const metrics = calculateCategoryMetrics('company_name_consistency', items);
    expect(metrics.confusion).toEqual({ tp: 1, tn: 1, fp: 1, fn: 1 });
    expect(metrics.precision).toEqual(metricFraction(1, 2));
    expect(metrics.recall).toEqual(metricFraction(1, 2));
    expect(metrics.f1.value).toBeCloseTo(0.5);
    expect(metrics.accuracy).toEqual(metricFraction(2, 4));
    expect(metrics.falsePositiveFlags).toBe(1);
    expect(metrics.missedInconsistencies).toBe(1);
    expect(metrics.unsupportedConfirmed).toBe(1);
    expect(metrics.statusConfusionMatrix.counts.FAIL.FAIL).toBe(1);
    expect(metrics.statusConfusionMatrix.counts.FAIL.PASS).toBe(1);
    expect(metrics.statusConfusionMatrix.counts.PASS.NEEDS_REVIEW).toBe(1);
  });

  it('does not treat unsupported PASS predictions as confirmed facts', () => {
    const ambiguous = item({
      category: 'missing_and_ambiguous_evidence',
      expectedStatus: 'NEEDS_REVIEW',
      predictedStatus: 'PASS',
    });
    const missing = item({
      category: 'registration_number_consistency',
      expectedStatus: 'MISSING',
      predictedStatus: 'PASS',
    });

    expect(ambiguous.unsupportedConfirmed).toBe(true);
    expect(ambiguous.ambiguousHandlingCorrect).toBe(false);
    expect(missing.unsupportedConfirmed).toBe(true);
    expect(missing.missedIssue).toBe(true);
    expect(missing.exactStatusMatch).toBe(false);
  });

  it('scores packet-level status from the labelled item statuses', () => {
    expect(packetStatusFromItems(['PASS', 'PASS'])).toBe('PASS');
    expect(packetStatusFromItems(['PASS', 'FAIL', 'NEEDS_REVIEW'])).toBe('FAIL');
    expect(packetStatusFromItems(['PASS', 'MISSING'])).toBe('MISSING');
    expect(packetStatusFromItems(['PASS', 'NEEDS_REVIEW'])).toBe('NEEDS_REVIEW');

    const packets: PacketEvaluation[] = [
      {
        scenarioId: 'SCN-A01',
        scenarioCategory: 'A-valid',
        title: 'valid',
        expectedPacketStatus: 'PASS',
        predictedPacketStatus: 'NEEDS_REVIEW',
        exactItemMatches: 10,
        itemCount: 11,
        exactPacketMatch: false,
        binaryOutcome: 'FP',
        falsePositiveFlag: true,
        missedInconsistency: false,
        advisoryOnly: true,
        humanDecisionRequired: true,
        deterministicFindingCount: 5,
        aiInterpretationCount: 0,
      },
    ];

    const metrics = calculateUs05Metrics(
      [
        item({
          category: 'required_document_presence',
          expectedStatus: 'PASS',
          predictedStatus: 'PASS',
        }),
        item({
          category: 'checklist_requirement_matching',
          itemKind: 'checklist',
          expectedStatus: 'PASS',
          predictedStatus: 'NEEDS_REVIEW',
        }),
      ],
      packets,
    );

    expect(metrics.byCategory.required_document_presence.confusion.tn).toBe(1);
    expect(metrics.byCategory.checklist_requirement_matching.confusion.fp).toBe(1);
    expect(metrics.completePacket.confusion.fp).toBe(1);
    expect(metrics.llmAssistedInterpretations.support).toBe(0);
    expect(metrics.llmAssistedInterpretations.precision.applicable).toBe(false);
  });
});

describe('US-05 synthetic dataset loader', () => {
  it('loads verification and checklist labels separately from input documents', async () => {
    const dataset = await loadUs05Dataset(defaultDatasetRoot());
    expect(dataset.seed).toBe(20261219);
    expect(dataset.scenarios).toHaveLength(16);
    expect(
      dataset.scenarios.every((scenario) => scenario.expectedVerificationResults.length === 5),
    ).toBe(true);
    expect(
      dataset.scenarios.some((scenario) =>
        scenario.expectedVerificationResults.some((finding) => finding.status === 'FAIL'),
      ),
    ).toBe(true);
    expect(
      dataset.scenarios.some((scenario) =>
        scenario.expectedChecklistReferences.some((item) => item.expectedStatus === 'MISSING'),
      ),
    ).toBe(true);
  });
});
