import type { FindingOrigin } from '../../verification/types';
import {
  isAmbiguousOrMissingStatus,
  isIssueStatus,
  type Us05Category,
  type Us05VerificationStatus,
} from './categories';
import { binaryOutcome } from './metrics';
import type { EvaluationTrack, ItemEvaluation } from './types';

export function evaluateItem(input: {
  scenarioId: string;
  scenarioCategory: string;
  itemId: string;
  itemKind: 'finding' | 'checklist';
  category: Us05Category;
  track: EvaluationTrack;
  expectedStatus: Us05VerificationStatus;
  predictedStatus: Us05VerificationStatus;
  expectedOrigin: FindingOrigin | null;
  predictedOrigin: FindingOrigin | null;
  explanation: string | null;
  predictedExplanation: string | null;
}): ItemEvaluation {
  const expectedIssue = isIssueStatus(input.expectedStatus);
  const predictedIssue = isIssueStatus(input.predictedStatus);
  const exactStatusMatch = input.expectedStatus === input.predictedStatus;
  const ambiguousOrMissingGold = isAmbiguousOrMissingStatus(input.expectedStatus);

  return {
    scenarioId: input.scenarioId,
    scenarioCategory: input.scenarioCategory,
    itemId: input.itemId,
    itemKind: input.itemKind,
    category: input.category,
    track: input.track,
    expectedStatus: input.expectedStatus,
    predictedStatus: input.predictedStatus,
    expectedOrigin: input.expectedOrigin,
    predictedOrigin: input.predictedOrigin,
    exactStatusMatch,
    expectedIssue,
    predictedIssue,
    binaryOutcome: binaryOutcome(expectedIssue, predictedIssue),
    falsePositiveFlag: !expectedIssue && predictedIssue,
    missedInconsistency: input.expectedStatus === 'FAIL' && input.predictedStatus !== 'FAIL',
    missedIssue: expectedIssue && !predictedIssue,
    ambiguousOrMissingGold,
    ambiguousHandlingCorrect: ambiguousOrMissingGold ? exactStatusMatch : null,
    unsupportedConfirmed: input.expectedStatus !== 'PASS' && input.predictedStatus === 'PASS',
    originMismatch:
      input.expectedOrigin != null &&
      input.predictedOrigin != null &&
      input.expectedOrigin !== input.predictedOrigin,
    explanation: input.explanation,
    predictedExplanation: input.predictedExplanation,
  };
}
