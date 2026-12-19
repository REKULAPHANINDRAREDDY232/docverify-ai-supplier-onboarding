import {
  candidateSetsEqual,
  candidateSetsOverlap,
  comparisonValue,
  normalizeCandidateSet,
  valuesArePartiallyRelated,
  valuesMatchExactly,
} from './normalize';
import { isUncertaintyStatus, type Us04FieldKey } from './fields';
import type { EvaluationOutcome, FieldEvaluation, GroundTruthField, PredictedField } from './types';

export interface CompareFieldContext {
  scenarioId: string;
  category: string;
  documentId: string;
  filename: string;
  fieldKey: Us04FieldKey;
}

export function evaluateField(
  context: CompareFieldContext,
  expected: GroundTruthField,
  predicted: PredictedField,
): FieldEvaluation {
  const notes: string[] = [];
  const expectedComparisonValue = comparisonValue(
    context.fieldKey,
    expected.value,
    expected.normalizedValue,
  );
  const predictedComparisonValue = comparisonValue(
    context.fieldKey,
    predicted.value,
    predicted.normalizedValue,
  );
  const expectedCandidates = expected.candidates
    ? normalizeCandidateSet(context.fieldKey, expected.candidates)
    : null;
  const predictedCandidates = predicted.candidates
    ? normalizeCandidateSet(context.fieldKey, predicted.candidates)
    : null;

  const statusMatch = expected.status === predicted.status;
  const predictedHasExtractedValue =
    predicted.status === 'EXTRACTED' && predictedComparisonValue != null;
  const valueMatch =
    expected.status === 'EXTRACTED' &&
    predictedHasExtractedValue &&
    valuesMatchExactly(
      context.fieldKey,
      expected.value,
      expected.normalizedValue,
      predicted.value,
      predicted.normalizedValue,
    );

  // Missing or null predicted values are never treated as successful value extractions.
  const exactMatch = expected.status === 'EXTRACTED' && valueMatch;
  if (expected.status === 'EXTRACTED' && !predictedHasExtractedValue) {
    notes.push('Gold value is present, but the system did not return an extracted value.');
  }
  if (expected.status !== 'EXTRACTED' && predicted.status === 'EXTRACTED') {
    notes.push('System extracted a value that ground truth does not confirm.');
  }
  if (expected.status === 'MISSING' && predicted.status === 'MISSING' && predictedComparisonValue) {
    notes.push(
      'Predicted MISSING status still carried a value and is not treated as a correct extraction.',
    );
  }

  const outcome = decideOutcome({
    fieldKey: context.fieldKey,
    expected,
    predicted,
    exactMatch,
    predictedHasExtractedValue,
    expectedComparisonValue,
    predictedComparisonValue,
    expectedCandidates,
    predictedCandidates,
    notes,
  });

  return {
    scenarioId: context.scenarioId,
    category: context.category,
    documentId: context.documentId,
    filename: context.filename,
    fieldKey: context.fieldKey,
    expectedStatus: expected.status,
    predictedStatus: predicted.status,
    expectedValue: expected.value,
    predictedValue: predicted.value,
    expectedNormalizedValue: expected.normalizedValue,
    predictedNormalizedValue: predicted.normalizedValue,
    expectedComparisonValue,
    predictedComparisonValue,
    expectedCandidates: expected.candidates ?? null,
    predictedCandidates: predicted.candidates ?? null,
    expectedPageNumber: expected.pageNumber,
    predictedPageNumber: predicted.pageNumber,
    exactMatch,
    valueMatch,
    statusMatch,
    missingFieldDetected: expected.status === 'MISSING' ? predicted.status === 'MISSING' : null,
    uncertaintyIdentified: isUncertaintyStatus(expected.status)
      ? isUncertaintyStatus(predicted.status)
      : null,
    outcome,
    notes,
  };
}

function decideOutcome(input: {
  fieldKey: Us04FieldKey;
  expected: GroundTruthField;
  predicted: PredictedField;
  exactMatch: boolean;
  predictedHasExtractedValue: boolean;
  expectedComparisonValue: string | null;
  predictedComparisonValue: string | null;
  expectedCandidates: string[] | null;
  predictedCandidates: string[] | null;
  notes: string[];
}): EvaluationOutcome {
  const { expected, predicted } = input;

  if (expected.status === 'EXTRACTED') {
    if (input.exactMatch) {
      return 'CORRECT';
    }
    if (
      predicted.status === 'EXTRACTED' &&
      input.predictedHasExtractedValue &&
      valuesArePartiallyRelated(
        input.fieldKey,
        expected.value,
        expected.normalizedValue,
        predicted.value,
        predicted.normalizedValue,
      )
    ) {
      input.notes.push('Extracted value is only a partial match of the gold value.');
      return 'PARTIAL';
    }
    if (
      predicted.status === 'AMBIGUOUS' &&
      input.expectedComparisonValue &&
      (input.predictedCandidates ?? []).includes(input.expectedComparisonValue)
    ) {
      input.notes.push(
        'Gold value was preserved as an ambiguous candidate rather than a confirmed extraction.',
      );
      return 'PARTIAL';
    }
    input.notes.push('Incorrect extracted value or missed extraction.');
    return 'INCORRECT';
  }

  if (expected.status === 'MISSING') {
    if (predicted.status === 'MISSING' && !input.predictedComparisonValue) {
      return 'CORRECT';
    }
    input.notes.push('Missing gold field was not detected as missing.');
    return 'INCORRECT';
  }

  if (expected.status === 'UNREADABLE') {
    if (predicted.status === 'UNREADABLE') {
      return 'CORRECT';
    }
    if (predicted.status === 'AMBIGUOUS') {
      input.notes.push(
        'Unreadable gold field was flagged as uncertain, but with the wrong status.',
      );
      return 'PARTIAL';
    }
    input.notes.push('Unreadable gold field was not identified as unreadable.');
    return 'INCORRECT';
  }

  // AMBIGUOUS
  if (predicted.status === 'AMBIGUOUS') {
    const goldCandidates = input.expectedCandidates ?? [];
    const predictedCandidates = input.predictedCandidates ?? [];
    if (goldCandidates.length > 0 && candidateSetsEqual(goldCandidates, predictedCandidates)) {
      return 'CORRECT';
    }
    if (goldCandidates.length === 0 || candidateSetsOverlap(goldCandidates, predictedCandidates)) {
      input.notes.push(
        'Ambiguity was identified, but the candidate set only partially matches gold.',
      );
      return 'PARTIAL';
    }
    input.notes.push('Ambiguous status matched, but the candidate values do not match gold.');
    return 'INCORRECT';
  }

  if (
    predicted.status === 'EXTRACTED' &&
    input.predictedComparisonValue &&
    (input.expectedCandidates ?? []).includes(input.predictedComparisonValue)
  ) {
    input.notes.push(
      'A conflicting gold field was collapsed to a single extracted value that appears in the gold candidates.',
    );
    return 'PARTIAL';
  }

  if (predicted.status === 'UNREADABLE') {
    input.notes.push('Ambiguous gold field was flagged as uncertain, but with the wrong status.');
    return 'PARTIAL';
  }

  input.notes.push('Ambiguous gold field was not identified as ambiguous.');
  return 'INCORRECT';
}
