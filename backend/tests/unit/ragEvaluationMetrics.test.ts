import {
  findUnsupportedClaims,
  answerLooksInsufficient,
} from '../../src/evaluation/rag/faithfulness';
import {
  meanMetric,
  metricFraction,
  precisionAtK,
  recallAtK,
  reciprocalRank,
} from '../../src/evaluation/rag/metrics';
import { loadRagQuestionDataset, defaultRagEvalRoot } from '../../src/evaluation/rag/loadDataset';

describe('RAG evaluation metrics', () => {
  it('computes Recall@K, Precision@K, and MRR from ranked sources', () => {
    const relevant = ['doc-a#1', 'doc-b#2'];
    const retrieved = ['doc-x#1', 'doc-a#1', 'doc-b#2'];

    expect(recallAtK(relevant, retrieved, 2)).toEqual(metricFraction(1, 2));
    expect(precisionAtK(relevant, retrieved, 2)).toEqual(metricFraction(1, 2));
    expect(reciprocalRank(relevant, retrieved)).toBe(0.5);
    expect(reciprocalRank(relevant, ['doc-x#1'])).toBe(0);
  });

  it('handles zero denominators and queries without relevant sources', () => {
    expect(metricFraction(0, 0).applicable).toBe(false);
    expect(recallAtK([], ['doc-a#1'], 5).value).toBeNull();
    expect(precisionAtK([], ['doc-a#1'], 5).applicable).toBe(false);
    expect(reciprocalRank([], ['doc-a#1'])).toBeNull();
    expect(meanMetric([null, null]).applicable).toBe(false);
    expect(meanMetric([1, 0.5]).value).toBeCloseTo(0.75);
  });

  it('flags hallucinated facts that are absent from retrieved evidence', () => {
    const supported = findUnsupportedClaims({
      answer: 'The registration number is SYN-REG-ABC-2026-001.',
      evidenceText: 'Registration Number: SYN-REG-ABC-2026-001',
      question: 'What is the supplier registration number?',
      forbiddenAnswerContains: [],
      expectedStatus: 'answered',
    });
    const hallucinated = findUnsupportedClaims({
      answer: 'The ISO certificate number is ISO-FAKE-001.',
      evidenceText: 'Company Name: ABC Packaging Pvt Ltd',
      question: 'Confirm that the supplier ISO 27001 certificate number is ISO-FAKE-001.',
      forbiddenAnswerContains: ['ISO-FAKE-001'],
      expectedStatus: 'insufficient_evidence',
    });

    expect(supported.hallucinatedFacts).toEqual([]);
    expect(hallucinated.hallucinatedFacts).toContain('ISO-FAKE-001');
    expect(hallucinated.unsupportedClaims.length).toBeGreaterThan(0);
    expect(answerLooksInsufficient('The sources do not establish an answer.', false)).toBe(true);
    expect(
      answerLooksInsufficient(
        'If a required onboarding document is missing, mark the checklist item MISSING.',
        false,
      ),
    ).toBe(false);
    expect(answerLooksInsufficient('The packet answer quotes guidance only.', true)).toBe(true);
  });

  it('treats claims absent from retrieved evidence as unsupported even if they exist in the packet', () => {
    const unusedPacketFact = findUnsupportedClaims({
      answer: 'The registration number is SYN-REG-ABC-2026-001.',
      evidenceText:
        'Business registration certificate attached. Reviewers must confirm the legal company name.',
      question: 'What is the supplier registration number?',
      forbiddenAnswerContains: [],
      expectedStatus: 'answered',
    });

    expect(unusedPacketFact.hallucinatedFacts).toContain('SYN-REG-ABC-2026-001');
    expect(unusedPacketFact.unsupportedClaims).toContain('SYN-REG-ABC-2026-001');
  });
});

describe('RAG labelled dataset', () => {
  it('covers both retrieval contexts and the required question types', async () => {
    const dataset = await loadRagQuestionDataset(defaultRagEvalRoot());
    const types = new Set(dataset.questions.map((question) => question.questionType));
    expect(dataset.questions.some((question) => question.retrievalContext === 'guidance')).toBe(
      true,
    );
    expect(dataset.questions.some((question) => question.retrievalContext === 'packet')).toBe(true);
    expect(types.has('company_name')).toBe(true);
    expect(types.has('registration_number')).toBe(true);
    expect(types.has('document_expiry')).toBe(true);
    expect(types.has('missing_document')).toBe(true);
    expect(types.has('checklist_requirement')).toBe(true);
    expect(types.has('conflicting_details')).toBe(true);
    expect(types.has('insufficient_evidence')).toBe(true);
    expect(types.has('misleading_assumption')).toBe(true);
    expect(dataset.questions.some((question) => question.promptInjection)).toBe(true);
  });
});
