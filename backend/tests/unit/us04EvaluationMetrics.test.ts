import path from 'node:path';
import { evaluateField } from '../../src/evaluation/us04/compare';
import { loadUs04Dataset, defaultDatasetRoot } from '../../src/evaluation/us04/loadDataset';
import { calculateUs04Metrics, metricFraction } from '../../src/evaluation/us04/metrics';
import { comparisonValue, valuesMatchExactly } from '../../src/evaluation/us04/normalize';
import type {
  ClassificationEvaluation,
  FieldEvaluation,
  GroundTruthField,
  PredictedField,
} from '../../src/evaluation/us04/types';
import type { Us04FieldKey } from '../../src/evaluation/us04/fields';

function gold(
  overrides: Partial<GroundTruthField> & Pick<GroundTruthField, 'status'>,
): GroundTruthField {
  return {
    value: null,
    normalizedValue: null,
    pageNumber: null,
    evidenceExcerpt: null,
    ...overrides,
  };
}

function pred(overrides: Partial<PredictedField> & Pick<PredictedField, 'status'>): PredictedField {
  return {
    value: null,
    normalizedValue: null,
    pageNumber: null,
    evidenceExcerpt: null,
    ambiguityReason: null,
    candidates: null,
    ...overrides,
  };
}

function evaluate(
  fieldKey: Us04FieldKey,
  expected: GroundTruthField,
  predicted: PredictedField,
): FieldEvaluation {
  return evaluateField(
    {
      scenarioId: 'SCN-TEST',
      category: 'test',
      documentId: 'doc-test',
      filename: 'test.pdf',
      fieldKey,
    },
    expected,
    predicted,
  );
}

function classification(
  documentId: string,
  expected: string,
  predicted: string,
): ClassificationEvaluation {
  return {
    scenarioId: 'SCN-TEST',
    category: 'test',
    documentId,
    filename: `${documentId}.pdf`,
    mimeType: 'application/pdf',
    expectedClassification: expected,
    predictedClassification: predicted,
    isAmbiguous: false,
    matchedSignals: [],
    correct: expected === predicted,
    parseWarnings: [],
    error: null,
    ocrUsed: false,
    extractionMethod: 'PDF_TEXT',
  };
}

describe('US-04 metric calculations', () => {
  it('returns a non-applicable fraction when the denominator is zero', () => {
    expect(metricFraction(0, 0)).toEqual({
      numerator: 0,
      denominator: 0,
      value: null,
      applicable: false,
    });
  });

  it('normalizes only values where normalization is justified', () => {
    expect(
      valuesMatchExactly(
        'LEGAL_COMPANY_NAME',
        'ABC Packaging Pvt. Ltd.',
        null,
        'ABC Packaging Pvt Ltd',
        'ABC Packaging Pvt Ltd',
      ),
    ).toBe(true);
    expect(
      valuesMatchExactly(
        'REGISTRATION_NUMBER',
        'syn-reg-abc-2026-001',
        null,
        'SYN-REG-ABC-2026-001',
        null,
      ),
    ).toBe(true);
    expect(
      valuesMatchExactly('ISSUE_DATE', '15 January 2026', null, '2026-01-15', '2026-01-15'),
    ).toBe(true);
    expect(
      valuesMatchExactly(
        'INSURANCE_COVERAGE_AMOUNT',
        'USD 2,000,000',
        null,
        'USD 2000000.00',
        'USD 2000000.00',
      ),
    ).toBe(true);
    expect(comparisonValue('EXPIRY_DATE', '2026-99-99', null)).toBe('2026-99-99');
    expect(
      valuesMatchExactly(
        'LEGAL_COMPANY_NAME',
        'ABC Packaging Pvt Ltd',
        null,
        'Other Trading Pvt Ltd',
        null,
      ),
    ).toBe(false);
  });

  it('does not count missing predicted values as correct extractions', () => {
    const missingPrediction = evaluate(
      'LEGAL_COMPANY_NAME',
      gold({
        status: 'EXTRACTED',
        value: 'ABC Packaging Pvt Ltd',
        normalizedValue: 'ABC Packaging Pvt Ltd',
      }),
      pred({ status: 'MISSING' }),
    );
    const missingGoldAndPrediction = evaluate(
      'TRADING_NAME',
      gold({ status: 'MISSING' }),
      pred({ status: 'MISSING' }),
    );

    expect(missingPrediction.exactMatch).toBe(false);
    expect(missingPrediction.outcome).toBe('INCORRECT');
    expect(missingGoldAndPrediction.exactMatch).toBe(false);
    expect(missingGoldAndPrediction.outcome).toBe('CORRECT');
    expect(missingGoldAndPrediction.missingFieldDetected).toBe(true);

    const metrics = calculateUs04Metrics(
      [classification('doc-1', 'BUSINESS_REGISTRATION', 'BUSINESS_REGISTRATION')],
      [missingPrediction, missingGoldAndPrediction],
    );

    expect(metrics.fieldExactMatchAccuracy).toEqual(metricFraction(0, 1));
    expect(metrics.missingFieldDetectionRate).toEqual(metricFraction(1, 1));
    expect(metrics.missingValuesCountedAsCorrectExtractions).toBe(0);
    expect(metrics.overallExtractionAccuracy).toEqual(metricFraction(1, 2));
  });

  it('records incorrect and partially correct extractions separately', () => {
    const exact = evaluate(
      'LEGAL_COMPANY_NAME',
      gold({
        status: 'EXTRACTED',
        value: 'ABC Packaging Pvt Ltd',
        normalizedValue: 'ABC Packaging Pvt Ltd',
      }),
      pred({
        status: 'EXTRACTED',
        value: 'ABC Packaging Pvt Ltd',
        normalizedValue: 'ABC Packaging Pvt Ltd',
      }),
    );
    const partial = evaluate(
      'LEGAL_COMPANY_NAME',
      gold({
        status: 'EXTRACTED',
        value: 'ABC Packaging',
        normalizedValue: 'ABC Packaging',
      }),
      pred({
        status: 'EXTRACTED',
        value: 'ABC Packaging Pvt Ltd',
        normalizedValue: 'ABC Packaging Pvt Ltd',
      }),
    );
    const incorrect = evaluate(
      'REGISTRATION_NUMBER',
      gold({
        status: 'EXTRACTED',
        value: 'SYN-REG-ABC-2026-001',
        normalizedValue: 'SYN-REG-ABC-2026-001',
      }),
      pred({
        status: 'EXTRACTED',
        value: 'SYN-REG-XYZ-2026-999',
        normalizedValue: 'SYN-REG-XYZ-2026-999',
      }),
    );

    expect(exact.outcome).toBe('CORRECT');
    expect(partial.outcome).toBe('PARTIAL');
    expect(partial.exactMatch).toBe(false);
    expect(incorrect.outcome).toBe('INCORRECT');

    const metrics = calculateUs04Metrics([], [exact, partial, incorrect]);
    expect(metrics.outcomeCounts).toEqual({
      correct: 1,
      partial: 1,
      incorrect: 1,
      total: 3,
    });
    expect(metrics.fieldExactMatchAccuracy).toEqual(metricFraction(1, 3));
    expect(metrics.fieldPrecision).toEqual(metricFraction(1, 3));
    expect(metrics.fieldRecall).toEqual(metricFraction(1, 3));
    expect(metrics.partiallyCorrectExtractions).toBe(1);
    expect(metrics.incorrectExtractions).toBe(1);
  });

  it('calculates classification accuracy, precision, recall, and uncertainty rates from labels', () => {
    const fields = [
      evaluate(
        'LEGAL_COMPANY_NAME',
        gold({
          status: 'EXTRACTED',
          value: 'ABC Packaging Pvt Ltd',
          normalizedValue: 'ABC Packaging Pvt Ltd',
        }),
        pred({
          status: 'EXTRACTED',
          value: 'ABC Packaging Pvt Ltd',
          normalizedValue: 'ABC Packaging Pvt Ltd',
        }),
      ),
      evaluate(
        'BANK_ACCOUNT_HOLDER',
        gold({ status: 'MISSING' }),
        pred({
          status: 'EXTRACTED',
          value: 'Invented Holder',
          normalizedValue: 'Invented Holder',
        }),
      ),
      evaluate(
        'LEGAL_COMPANY_NAME',
        gold({
          status: 'AMBIGUOUS',
          candidates: ['ABC Packaging Pvt Ltd', 'ABC Packaging Trading Pvt Ltd'],
        }),
        pred({
          status: 'AMBIGUOUS',
          candidates: ['ABC Packaging Pvt Ltd', 'ABC Packaging Trading Pvt Ltd'],
        }),
      ),
      evaluate(
        'EXPIRY_DATE',
        gold({
          status: 'UNREADABLE',
          pageNumber: 1,
          evidenceExcerpt: 'Expiry Date: [illegible]',
        }),
        pred({ status: 'UNREADABLE' }),
      ),
      evaluate(
        'ISSUE_DATE',
        gold({
          status: 'AMBIGUOUS',
          value: '03/04/2026',
          candidates: ['03/04/2026'],
        }),
        pred({
          status: 'EXTRACTED',
          value: '03/04/2026',
        }),
      ),
    ];

    const metrics = calculateUs04Metrics(
      [
        classification('reg', 'BUSINESS_REGISTRATION', 'BUSINESS_REGISTRATION'),
        classification('bank', 'BANK_CONFIRMATION', 'UNKNOWN'),
        classification('ins', 'INSURANCE_CERTIFICATE', 'INSURANCE_CERTIFICATE'),
      ],
      fields,
    );

    expect(metrics.classificationAccuracy).toEqual(metricFraction(2, 3));
    expect(metrics.classificationByDocumentType).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          documentType: 'BUSINESS_REGISTRATION',
          accuracy: metricFraction(1, 1),
        }),
        expect.objectContaining({
          documentType: 'BANK_CONFIRMATION',
          accuracy: metricFraction(0, 1),
        }),
        expect.objectContaining({
          documentType: 'INSURANCE_CERTIFICATE',
          accuracy: metricFraction(1, 1),
        }),
      ]),
    );
    expect(metrics.fieldExactMatchAccuracy).toEqual(metricFraction(1, 1));
    expect(metrics.fieldPrecision).toEqual(metricFraction(1, 3));
    expect(metrics.fieldRecall).toEqual(metricFraction(1, 1));
    expect(metrics.missingFieldDetectionRate).toEqual(metricFraction(0, 1));
    expect(metrics.uncertaintyIdentificationRate).toEqual(metricFraction(2, 3));
    expect(metrics.uncertaintyExactStatusRate).toEqual(metricFraction(2, 3));
    expect(fields[4].outcome).toBe('PARTIAL');
  });
});

describe('US-04 synthetic dataset loader', () => {
  it('loads labelled documents and keeps ground truth separate from inputs', async () => {
    const dataset = await loadUs04Dataset(defaultDatasetRoot());
    expect(dataset.seed).toBe(20261219);
    expect(dataset.documents.length).toBeGreaterThan(0);
    expect(
      dataset.documents.every((document) =>
        document.absoluteInputPath.includes(`${path.sep}inputs${path.sep}`),
      ),
    ).toBe(true);
    expect(
      dataset.documents.some(
        (document) =>
          document.expectedClassification === 'BUSINESS_REGISTRATION' ||
          document.expectedClassification === 'BANK_CONFIRMATION' ||
          document.expectedClassification === 'INSURANCE_CERTIFICATE',
      ),
    ).toBe(true);

    const ambiguous = dataset.documents
      .flatMap((document) =>
        Object.values(document.expectedExtractedFields).map((field) => field.status),
      )
      .filter(
        (status) => status === 'AMBIGUOUS' || status === 'MISSING' || status === 'UNREADABLE',
      );
    expect(ambiguous.length).toBeGreaterThan(0);
  });
});
