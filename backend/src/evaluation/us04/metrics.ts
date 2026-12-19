import { US04_CLASSIFICATION_TYPES, US04_FIELD_KEYS, type Us04FieldKey } from './fields';
import type {
  ClassificationEvaluation,
  FieldEvaluation,
  FieldMetricBreakdown,
  MetricFraction,
  Us04Metrics,
} from './types';

export const US04_METRIC_DEFINITIONS: Record<string, string> = {
  classificationAccuracy:
    'Share of documents whose predicted type equals the ground-truth classification. UNKNOWN or a different type is incorrect.',
  fieldExactMatchAccuracy:
    'Among fields labelled EXTRACTED in ground truth, share where the system also returned EXTRACTED and the values match after justified field-specific normalization. Missing predicted values are never counted as correct extractions.',
  fieldPrecision:
    'Among system EXTRACTED values, share that match a ground-truth EXTRACTED value after justified normalization. A mismatched extracted value is a false positive.',
  fieldRecall:
    'Among ground-truth EXTRACTED fields, share recovered as an EXTRACTED value that matches after justified normalization.',
  overallExtractionAccuracy:
    'Share of all evaluated fields whose status and value/candidate handling fully match ground truth. Correct missing-field detections count here as field handling, not as successful value extractions.',
  missingFieldDetectionRate:
    'Among fields labelled MISSING in ground truth, share predicted MISSING. Extracting a value for a missing field is a miss and is not a correct extraction.',
  uncertaintyIdentificationRate:
    'Among fields labelled UNREADABLE or AMBIGUOUS in ground truth, share predicted as UNREADABLE or AMBIGUOUS.',
  uncertaintyExactStatusRate:
    'Among fields labelled UNREADABLE or AMBIGUOUS in ground truth, share predicted with the same uncertainty status.',
  partialExtraction:
    'Partial matches include substring-only value overlap, collapsing an ambiguous gold field to one gold candidate, or flagging the wrong uncertainty status.',
};

export function metricFraction(numerator: number, denominator: number): MetricFraction {
  if (denominator <= 0) {
    return {
      numerator,
      denominator,
      value: null,
      applicable: false,
    };
  }

  return {
    numerator,
    denominator,
    value: numerator / denominator,
    applicable: true,
  };
}

export function calculateUs04Metrics(
  classifications: ClassificationEvaluation[],
  fields: FieldEvaluation[],
): Us04Metrics {
  const classificationCorrect = classifications.filter((item) => item.correct).length;
  const goldExtracted = fields.filter((field) => field.expectedStatus === 'EXTRACTED');
  const predictedExtracted = fields.filter((field) => field.predictedStatus === 'EXTRACTED');
  const truePositives = fields.filter((field) => field.exactMatch);
  const falsePositives = predictedExtracted.filter((field) => !field.exactMatch);
  const falseNegatives = goldExtracted.filter((field) => !field.exactMatch);
  const goldMissing = fields.filter((field) => field.expectedStatus === 'MISSING');
  const goldUncertain = fields.filter(
    (field) => field.expectedStatus === 'UNREADABLE' || field.expectedStatus === 'AMBIGUOUS',
  );

  const missingValuesCountedAsCorrectExtractions = fields.filter(
    (field) =>
      field.exactMatch &&
      (field.expectedStatus !== 'EXTRACTED' ||
        field.predictedStatus !== 'EXTRACTED' ||
        field.predictedComparisonValue == null),
  ).length;

  return {
    classificationAccuracy: metricFraction(classificationCorrect, classifications.length),
    classificationByDocumentType: classificationBreakdown(classifications),
    fieldExactMatchAccuracy: metricFraction(truePositives.length, goldExtracted.length),
    fieldPrecision: metricFraction(
      truePositives.length,
      truePositives.length + falsePositives.length,
    ),
    fieldRecall: metricFraction(truePositives.length, truePositives.length + falseNegatives.length),
    overallExtractionAccuracy: metricFraction(
      fields.filter((field) => field.outcome === 'CORRECT').length,
      fields.length,
    ),
    missingFieldDetectionRate: metricFraction(
      goldMissing.filter((field) => field.predictedStatus === 'MISSING').length,
      goldMissing.length,
    ),
    uncertaintyIdentificationRate: metricFraction(
      goldUncertain.filter(
        (field) => field.predictedStatus === 'UNREADABLE' || field.predictedStatus === 'AMBIGUOUS',
      ).length,
      goldUncertain.length,
    ),
    uncertaintyExactStatusRate: metricFraction(
      goldUncertain.filter((field) => field.predictedStatus === field.expectedStatus).length,
      goldUncertain.length,
    ),
    fieldBreakdown: US04_FIELD_KEYS.map((fieldKey) => fieldBreakdown(fieldKey, fields)),
    outcomeCounts: {
      correct: fields.filter((field) => field.outcome === 'CORRECT').length,
      partial: fields.filter((field) => field.outcome === 'PARTIAL').length,
      incorrect: fields.filter((field) => field.outcome === 'INCORRECT').length,
      total: fields.length,
    },
    incorrectExtractions: fields.filter((field) => field.outcome === 'INCORRECT').length,
    partiallyCorrectExtractions: fields.filter((field) => field.outcome === 'PARTIAL').length,
    missingValuesCountedAsCorrectExtractions,
  };
}

function classificationBreakdown(
  classifications: ClassificationEvaluation[],
): Us04Metrics['classificationByDocumentType'] {
  const types = [
    ...US04_CLASSIFICATION_TYPES,
    ...unique(
      classifications
        .map((item) => item.expectedClassification)
        .filter((type) => !(US04_CLASSIFICATION_TYPES as readonly string[]).includes(type)),
    ),
  ];

  return types.map((documentType) => {
    const supportItems = classifications.filter(
      (item) => item.expectedClassification === documentType,
    );
    const correct = supportItems.filter((item) => item.correct).length;
    return {
      documentType,
      support: supportItems.length,
      correct,
      accuracy: metricFraction(correct, supportItems.length),
    };
  });
}

function fieldBreakdown(fieldKey: Us04FieldKey, fields: FieldEvaluation[]): FieldMetricBreakdown {
  const subset = fields.filter((field) => field.fieldKey === fieldKey);
  const goldExtracted = subset.filter((field) => field.expectedStatus === 'EXTRACTED');
  const predictedExtracted = subset.filter((field) => field.predictedStatus === 'EXTRACTED');
  const truePositives = subset.filter((field) => field.exactMatch);
  const goldMissing = subset.filter((field) => field.expectedStatus === 'MISSING');
  const goldUncertain = subset.filter(
    (field) => field.expectedStatus === 'UNREADABLE' || field.expectedStatus === 'AMBIGUOUS',
  );

  return {
    fieldKey,
    supportExtracted: goldExtracted.length,
    supportMissing: goldMissing.length,
    supportUnreadable: subset.filter((field) => field.expectedStatus === 'UNREADABLE').length,
    supportAmbiguous: subset.filter((field) => field.expectedStatus === 'AMBIGUOUS').length,
    exactMatch: metricFraction(truePositives.length, goldExtracted.length),
    precision: metricFraction(truePositives.length, predictedExtracted.length),
    recall: metricFraction(truePositives.length, goldExtracted.length),
    missingFieldDetection: metricFraction(
      goldMissing.filter((field) => field.predictedStatus === 'MISSING').length,
      goldMissing.length,
    ),
    uncertaintyIdentification: metricFraction(
      goldUncertain.filter(
        (field) => field.predictedStatus === 'UNREADABLE' || field.predictedStatus === 'AMBIGUOUS',
      ).length,
      goldUncertain.length,
    ),
    correct: subset.filter((field) => field.outcome === 'CORRECT').length,
    partial: subset.filter((field) => field.outcome === 'PARTIAL').length,
    incorrect: subset.filter((field) => field.outcome === 'INCORRECT').length,
  };
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values));
}
