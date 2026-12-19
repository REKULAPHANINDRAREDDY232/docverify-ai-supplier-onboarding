import { ExtractedFieldKey, ExtractedFieldStatus } from '@prisma/client';
import { LlmService } from '../../src/llm/llmClient';
import type { LlmProvider } from '../../src/llm/types';
import { LocalDeterministicEmbeddingProvider } from '../../src/rag/embeddingProvider';
import { SemanticRetrievalService } from '../../src/rag/retrievalService';
import { InMemoryVectorStore } from '../../src/rag/vectorStore';
import {
  normalizeCompanyName,
  normalizeRegistrationNumber,
  runDeterministicVerification,
} from '../../src/verification/deterministicRules';
import { buildSupplierVerificationReport } from '../../src/verification/verificationEngine';

const noopSleep = async () => {};

describe('AI-assisted supplier verification engine (US-05)', () => {
  it('normalizes company names and registration numbers deterministically', () => {
    expect(normalizeCompanyName('ABC Packaging Private Limited')).toBe('abc packaging pvt ltd');
    expect(normalizeCompanyName('ABC Packaging Pvt. Ltd.')).toBe('abc packaging pvt ltd');
    expect(normalizeRegistrationNumber('REG-2026/001')).toBe('REG2026001');
    expect(normalizeRegistrationNumber('reg 2026 001')).toBe('REG2026001');
  });

  it('detects missing documents, type mismatches, name/registration discrepancies, and expired dates deterministically', () => {
    const findings = runDeterministicVerification({
      supplierId: 'sup-1',
      profile: {
        legalName: 'Apex Precision Ltd',
        tradingName: 'Apex Parts',
        registrationNumber: 'REG-2026-100',
      },
      requiredDocumentTypeCodes: [
        'BUSINESS_REGISTRATION',
        'BANK_CONFIRMATION',
        'INSURANCE_CERTIFICATE',
      ],
      referenceDate: new Date('2026-12-11T00:00:00.000Z'),
      activeDocuments: [
        {
          id: 'doc-1',
          originalFilename: 'reg.pdf',
          selectedDocumentTypeCode: 'BUSINESS_REGISTRATION',
          detectedDocumentType: 'BANK_CONFIRMATION', // mismatch -> FAIL
          extractionCompleted: true,
          fields: [
            {
              fieldKey: ExtractedFieldKey.LEGAL_COMPANY_NAME,
              status: ExtractedFieldStatus.EXTRACTED,
              value: 'Different Holdings GmbH', // mismatch -> FAIL
              normalizedValue: 'Different Holdings GmbH',
              pageNumber: 1,
              evidenceExcerpt: 'Legal Name: Different Holdings GmbH',
              ambiguityReason: null,
            },
            {
              fieldKey: ExtractedFieldKey.REGISTRATION_NUMBER,
              status: ExtractedFieldStatus.EXTRACTED,
              value: 'REG-9999-000', // mismatch -> FAIL
              normalizedValue: 'REG-9999-000',
              pageNumber: 1,
              evidenceExcerpt: 'Reg No: REG-9999-000',
              ambiguityReason: null,
            },
          ],
        },
        {
          id: 'doc-2',
          originalFilename: 'insurance.pdf',
          selectedDocumentTypeCode: 'INSURANCE_CERTIFICATE',
          detectedDocumentType: 'INSURANCE_CERTIFICATE',
          extractionCompleted: true,
          fields: [
            {
              fieldKey: ExtractedFieldKey.EXPIRY_DATE,
              status: ExtractedFieldStatus.EXTRACTED,
              value: '2026-06-01', // expired before 2026-12-11 -> FAIL
              normalizedValue: '2026-06-01',
              pageNumber: 2,
              evidenceExcerpt: 'Valid Until: 2026-06-01',
              ambiguityReason: null,
            },
          ],
        },
      ],
    });

    const byCode = new Map(findings.map((f) => [f.code, f]));
    expect(byCode.get('REQUIRED_DOCUMENTS_PRESENT')?.status).toBe('MISSING');
    expect(byCode.get('DOCUMENT_TYPE_MATCH')?.status).toBe('FAIL');
    expect(byCode.get('LEGAL_NAME_CONSISTENCY')?.status).toBe('FAIL');
    expect(byCode.get('REGISTRATION_NUMBER_CONSISTENCY')?.status).toBe('FAIL');
    expect(byCode.get('DOCUMENT_VALIDITY_DATES')?.status).toBe('FAIL');
    expect(findings.every((f) => f.origin === 'DETERMINISTIC_RULE')).toBe(true);
  });

  it('combines deterministic rules, RAG checklist guidance, and advisory LLM interpretation with distinct origins', async () => {
    const embedder = new LocalDeterministicEmbeddingProvider(128);
    const vectorStore = new InMemoryVectorStore();
    const guidanceText =
      'Insurance certificate must confirm at least USD 5,000,000 public liability coverage and valid expiry date.';
    const [vec] = await embedder.embed([guidanceText]);

    await vectorStore.upsertPoints([
      {
        id: 'rag-pt-1',
        vector: vec,
        payload: {
          workspaceId: 'default',
          supplierId: null,
          sourceId: 'policy-ins-v2',
          sourceTitle: 'Supplier Insurance Checklist Policy',
          sourceVersion: '2.0',
          effectiveDate: '2026-01-01T00:00:00.000Z',
          documentType: 'INSURANCE_CERTIFICATE',
          pageNumber: 4,
          checklistItemId: 'chk-ins',
          chunkIndex: 0,
          content: guidanceText,
          isApproved: true,
          isActive: true,
        },
      },
    ]);

    const retrievalService = new SemanticRetrievalService({
      embeddingProvider: embedder,
      vectorStore,
      defaultMinSimilarity: 0.05,
    });

    const mockLlmProvider: LlmProvider = {
      name: 'mock-llm',
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          items: [
            {
              itemId: 'chk-ins',
              suggestedStatus: 'pass',
              rationale:
                'Insurance certificate shows USD 5,000,000 coverage valid until 2028-01-01.',
              evidence: [
                {
                  documentId: 'doc-ins-1',
                  page: 1,
                  excerpt: 'Coverage Amount: USD 5,000,000',
                },
              ],
            },
          ],
          advisoryOnly: true,
        }),
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      }),
    };
    const llmService = new LlmService(mockLlmProvider, { maxRetries: 0, sleepFn: noopSleep });

    const report = await buildSupplierVerificationReport(
      {
        supplierId: 'sup-clean',
        profile: {
          legalName: 'Nordic Components Limited',
          tradingName: 'Nordic Components',
          registrationNumber: 'SE-2026-4455',
        },
        requiredDocumentTypeCodes: ['INSURANCE_CERTIFICATE'],
        referenceDate: new Date('2026-12-11T00:00:00.000Z'),
        activeDocuments: [
          {
            id: 'doc-ins-1',
            originalFilename: 'nordic-insurance.pdf',
            selectedDocumentTypeCode: 'INSURANCE_CERTIFICATE',
            detectedDocumentType: 'INSURANCE_CERTIFICATE',
            extractionCompleted: true,
            fields: [
              {
                fieldKey: ExtractedFieldKey.LEGAL_COMPANY_NAME,
                status: ExtractedFieldStatus.EXTRACTED,
                value: 'Nordic Components Ltd.',
                normalizedValue: 'Nordic Components Ltd.',
                pageNumber: 1,
                evidenceExcerpt: 'Insured: Nordic Components Ltd.',
                ambiguityReason: null,
              },
              {
                fieldKey: ExtractedFieldKey.REGISTRATION_NUMBER,
                status: ExtractedFieldStatus.EXTRACTED,
                value: 'SE 2026 4455',
                normalizedValue: 'SE 2026 4455',
                pageNumber: 1,
                evidenceExcerpt: 'Reg: SE 2026 4455',
                ambiguityReason: null,
              },
              {
                fieldKey: ExtractedFieldKey.EXPIRY_DATE,
                status: ExtractedFieldStatus.EXTRACTED,
                value: '2028-01-01',
                normalizedValue: '2028-01-01',
                pageNumber: 1,
                evidenceExcerpt: 'Valid Until: 2028-01-01',
                ambiguityReason: null,
              },
              {
                fieldKey: ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT,
                status: ExtractedFieldStatus.EXTRACTED,
                value: 'USD 5,000,000',
                normalizedValue: 'USD 5000000.00',
                pageNumber: 1,
                evidenceExcerpt: 'Coverage Amount: USD 5,000,000',
                ambiguityReason: null,
              },
            ],
          },
        ],
        checklistItems: [
          {
            id: 'chk-ins',
            title: 'Public liability insurance coverage',
            criteria: 'Confirm USD 5,000,000 public liability coverage and valid expiry date',
            documentTypeCode: 'INSURANCE_CERTIFICATE',
          },
        ],
      },
      { retrievalService, llmService },
    );

    expect(report.advisoryOnly).toBe(true);
    expect(report.humanDecisionRequired).toBe(true);
    expect(report.summary.fail).toBe(0);
    expect(report.summary.deterministicFindings).toBe(5);
    expect(report.summary.aiInterpretations).toBe(1);
    expect(report.promptTrace).toMatchObject({
      promptId: 'docverify.checklist_verification',
      promptVersion: '1.0.0',
    });

    expect(report.checklistEvaluations[0]).toMatchObject({
      checklistItemId: 'chk-ins',
      status: 'PASS',
      origin: 'AI_INTERPRETATION',
    });
    expect(report.checklistEvaluations[0].guidanceSources[0]).toMatchObject({
      sourceKind: 'CHECKLIST_GUIDANCE',
      sourceId: 'policy-ins-v2',
      version: '2.0',
      pageNumber: 4,
    });
    expect(report.checklistEvaluations[0].documentSources[0]).toMatchObject({
      sourceKind: 'SUPPLIER_DOCUMENT',
      sourceId: 'doc-ins-1',
      pageNumber: 1,
    });
  });

  it('confirms uploaded checklist items from extracted evidence when the LLM is disabled', async () => {
    const retrievalService = new SemanticRetrievalService({
      embeddingProvider: new LocalDeterministicEmbeddingProvider(128),
      vectorStore: new InMemoryVectorStore(),
    });

    const report = await buildSupplierVerificationReport(
      {
        supplierId: 'sup-valid',
        profile: {
          legalName: 'ABC Packaging Pvt Ltd',
          tradingName: 'ABC Packaging',
          registrationNumber: 'SYN-REG-ABC-2026-001',
        },
        requiredDocumentTypeCodes: [
          'BUSINESS_REGISTRATION',
          'BANK_CONFIRMATION',
          'INSURANCE_CERTIFICATE',
        ],
        referenceDate: new Date('2026-12-19T00:00:00.000Z'),
        activeDocuments: [
          {
            id: 'doc-reg',
            originalFilename: 'business-registration.pdf',
            selectedDocumentTypeCode: 'BUSINESS_REGISTRATION',
            detectedDocumentType: 'BUSINESS_REGISTRATION',
            extractionCompleted: true,
            fields: [
              {
                fieldKey: ExtractedFieldKey.LEGAL_COMPANY_NAME,
                status: ExtractedFieldStatus.EXTRACTED,
                value: 'ABC Packaging Pvt Ltd',
                normalizedValue: 'ABC Packaging Pvt Ltd',
                pageNumber: 1,
                evidenceExcerpt: 'Company Name: ABC Packaging Pvt Ltd',
                ambiguityReason: null,
              },
              {
                fieldKey: ExtractedFieldKey.REGISTRATION_NUMBER,
                status: ExtractedFieldStatus.EXTRACTED,
                value: 'SYN-REG-ABC-2026-001',
                normalizedValue: 'SYN-REG-ABC-2026-001',
                pageNumber: 2,
                evidenceExcerpt: 'Registration Number: SYN-REG-ABC-2026-001',
                ambiguityReason: null,
              },
            ],
          },
          {
            id: 'doc-ins',
            originalFilename: 'insurance-certificate.jpg',
            selectedDocumentTypeCode: 'INSURANCE_CERTIFICATE',
            detectedDocumentType: 'INSURANCE_CERTIFICATE',
            extractionCompleted: true,
            fields: [
              {
                fieldKey: ExtractedFieldKey.EXPIRY_DATE,
                status: ExtractedFieldStatus.EXTRACTED,
                value: '2025-01-15',
                normalizedValue: '2025-01-15',
                pageNumber: 1,
                evidenceExcerpt: 'Expiry Date: 2025-01-15',
                ambiguityReason: null,
              },
            ],
          },
        ],
        checklistItems: [
          {
            id: 'chk-reg-attached',
            title: 'Business registration certificate attached',
            criteria: 'Registration certificate is present.',
            documentTypeCode: 'BUSINESS_REGISTRATION',
          },
          {
            id: 'chk-ins-effective',
            title: 'Insurance cover is currently effective',
            criteria: 'Insurance expiry date is after the reference date.',
            documentTypeCode: 'INSURANCE_CERTIFICATE',
          },
        ],
      },
      { retrievalService, llmService: null },
    );

    expect(report.checklistEvaluations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ checklistItemId: 'chk-reg-attached', status: 'PASS' }),
        expect.objectContaining({ checklistItemId: 'chk-ins-effective', status: 'FAIL' }),
      ]),
    );
    expect(report.humanDecisionRequired).toBe(true);
  });
});
