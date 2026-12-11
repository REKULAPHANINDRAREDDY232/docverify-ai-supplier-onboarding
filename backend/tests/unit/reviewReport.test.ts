import { ExtractedFieldStatus } from '@prisma/client';
import { LlmService } from '../../src/llm/llmClient';
import type { LlmProvider } from '../../src/llm/types';
import { buildEvidenceLinkedReviewReport } from '../../src/verification/reviewReportService';
import type { SupplierVerificationReport } from '../../src/verification/types';

const noopSleep = async () => {};

function makeVerificationReport(): SupplierVerificationReport {
  return {
    supplierId: 'sup-us06',
    generatedAt: '2026-12-11T12:00:00.000Z',
    advisoryOnly: true,
    humanDecisionRequired: true,
    summary: {
      pass: 3,
      fail: 1,
      needsReview: 1,
      missing: 0,
      notApplicable: 0,
      deterministicFindings: 5,
      aiInterpretations: 0,
    },
    deterministicFindings: [
      {
        findingId: 'rule.legal_name_consistency',
        code: 'LEGAL_NAME_CONSISTENCY',
        title: 'Legal company name consistency across documents',
        status: 'FAIL',
        origin: 'DETERMINISTIC_RULE',
        explanation: 'Found 1 company name discrepancy.',
        discrepancies: [
          {
            field: 'LEGAL_COMPANY_NAME',
            expected: 'Corrected Legal Name Ltd',
            actual: 'Original Doc Name Ltd',
            documentId: 'doc-reg-1',
            pageNumber: 1,
          },
        ],
        sources: [
          {
            sourceKind: 'SUPPLIER_DOCUMENT',
            sourceId: 'doc-reg-1',
            title: 'registration.pdf',
            pageNumber: 1,
            excerpt: 'Legal Name: Original Doc Name Ltd',
          },
        ],
      },
    ],
    checklistEvaluations: [
      {
        checklistItemId: 'chk-1',
        title: 'Verify legal company name',
        criteria: 'Legal name must match registration certificate',
        status: 'NEEDS_REVIEW',
        origin: 'DETERMINISTIC_RULE',
        explanation: 'Awaiting reviewer confirmation.',
        guidanceSources: [
          {
            sourceKind: 'CHECKLIST_GUIDANCE',
            sourceId: 'policy-v2',
            title: 'Onboarding Policy',
            version: '2.0',
            pageNumber: 2,
            excerpt: 'Confirm exact legal name against registration certificate.',
          },
        ],
        documentSources: [
          {
            sourceKind: 'SUPPLIER_DOCUMENT',
            sourceId: 'doc-reg-1',
            title: 'registration.pdf',
            pageNumber: 1,
            excerpt: 'Legal Name: Original Doc Name Ltd',
          },
        ],
      },
    ],
    promptTrace: null,
  };
}

describe('Evidence-linked AI review report (US-06)', () => {
  it('preserves original extracted values alongside reviewer corrections, exposes conflicts, and strips unsupported LLM citations', async () => {
    const mockProvider: LlmProvider = {
      name: 'mock-llm',
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          explanation:
            'The registration certificate lists "Original Doc Name Ltd", which differs from the updated profile value.',
          citations: [
            {
              documentId: 'doc-reg-1',
              page: 1,
              excerpt: 'Legal Name: Original Doc Name Ltd',
            },
            {
              documentId: 'hallucinated-doc-999', // must be stripped!
              page: 5,
              excerpt: 'Invented citation',
            },
          ],
          insufficientEvidence: false,
          reviewerActionRequired: true,
        }),
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      }),
    };

    const llmService = new LlmService(mockProvider, { maxRetries: 0, sleepFn: noopSleep });

    const report = await buildEvidenceLinkedReviewReport(
      {
        supplierId: 'sup-us06',
        verificationReport: makeVerificationReport(),
        humanDecisionsCount: 1,
        comparisonRows: [
          {
            fieldKey: 'LEGAL_COMPANY_NAME',
            label: 'Legal company name',
            profileValue: 'Corrected Legal Name Ltd',
            status: ExtractedFieldStatus.EXTRACTED,
            extractedValue: 'Original Doc Name Ltd',
            normalizedValue: 'Original Doc Name Ltd',
            matchesProfile: false,
            sources: [
              {
                documentId: 'doc-reg-1',
                originalFilename: 'registration.pdf',
                documentTypeCode: 'BUSINESS_REGISTRATION',
                pageNumber: 1,
                status: ExtractedFieldStatus.EXTRACTED,
                value: 'Original Doc Name Ltd',
                normalizedValue: 'Original Doc Name Ltd',
                evidenceExcerpt: 'Legal Name: Original Doc Name Ltd',
                ambiguityReason: null,
              },
            ],
          },
        ],
      },
      { llmService },
    );

    expect(report.advisoryOnly).toBe(true);
    expect(report.humanDecisionRequired).toBe(true);
    expect(report.humanDecisionsCount).toBe(1);

    // Extracted fact preserves original value even after reviewer correction
    expect(report.extractedFacts[0]).toMatchObject({
      factType: 'EXTRACTED_FACT',
      originalExtractedValue: 'Original Doc Name Ltd',
      currentProfileValue: 'Corrected Legal Name Ltd',
      wasCorrectedByReviewer: true,
      isUncertainOrConflicting: true,
    });

    // Model and prompt version are recorded
    expect(report.modelInfo).toMatchObject({
      provider: 'mock-llm',
      model: 'gpt-4o-mini',
      promptId: 'docverify.evidence_explanation',
      promptVersion: '1.0.0',
    });

    // Hallucinated citation is stripped; only verified doc-reg-1 remains
    expect(report.aiExplanation.origin).toBe('AI_INTERPRETATION');
    expect(report.aiExplanation.citations).toHaveLength(1);
    expect(report.aiExplanation.citations[0].sourceId).toBe('doc-reg-1');
  });
});
