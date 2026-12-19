import { DetectedDocumentType, ExtractedFieldKey, ExtractedFieldStatus } from '@prisma/client';
import { identifyDocumentType } from '../../src/extraction/classifier';
import { parseDocumentBuffer } from '../../src/extraction/documentParser';
import { extractFieldsFromPages } from '../../src/extraction/fieldExtractor';
import { validateAndNormalizeLlmExtraction } from '../../src/llm/documentExtractionSchema';
import { LlmService } from '../../src/llm/llmClient';
import type { LlmProvider } from '../../src/llm/types';
import {
  checklistVerificationOutputSchema,
  createDefaultPromptRegistry,
  executeVersionedPrompt,
} from '../../src/prompts';
import { LocalDeterministicEmbeddingProvider } from '../../src/rag/embeddingProvider';
import { SemanticRetrievalService } from '../../src/rag/retrievalService';
import { InMemoryVectorStore } from '../../src/rag/vectorStore';
import {
  buildAiExecutionRecordData,
  sanitizeAiAuditPayload,
} from '../../src/services/aiAuditService';
import { runDeterministicVerification } from '../../src/verification/deterministicRules';
import { buildEvidenceLinkedReviewReport } from '../../src/verification/reviewReportService';
import type { SupplierVerificationReport } from '../../src/verification/types';
import { buildDigitalPdf } from '../helpers';

const noopSleep = async () => {};

describe('Phase 3 required unit coverage', () => {
  it('extracts text and pages from a synthetic digital PDF', async () => {
    const pdf = buildDigitalPdf([
      [
        'Certificate of Incorporation',
        'Legal Company Name: ABC Packaging Pvt Ltd',
        'Registration Number: SYN-REG-ABC-2026-001',
      ],
    ]);

    const parsed = await parseDocumentBuffer(pdf, 'application/pdf', { ocrEnabled: false });
    expect(parsed.pageCount).toBe(1);
    expect(parsed.normalizedText).toContain('ABC Packaging Pvt Ltd');
    expect(parsed.pages[0]?.pageNumber).toBe(1);
  });

  it('rejects unreadable document buffers with a processing error', async () => {
    await expect(parseDocumentBuffer(Buffer.from('not-a-document'), 'application/pdf')).rejects.toThrow();
  });

  it('classifies synthetic registration, bank, and insurance text', () => {
    expect(identifyDocumentType('Certificate of Incorporation\nRegistration Number: SYN-1').detectedType).toBe(
      DetectedDocumentType.BUSINESS_REGISTRATION,
    );
    expect(identifyDocumentType('Bank confirmation\nAccount Holder: ABC Packaging Pvt Ltd').detectedType).toBe(
      DetectedDocumentType.BANK_CONFIRMATION,
    );
    expect(
      identifyDocumentType('Certificate of Insurance\nPublic liability coverage USD 5000000').detectedType,
    ).toBe(DetectedDocumentType.INSURANCE_CERTIFICATE);
    expect(identifyDocumentType('').detectedType).toBe(DetectedDocumentType.UNKNOWN);
  });

  it('extracts structured supplier fields from classified pages', () => {
    const text = [
      'Certificate of Incorporation',
      'Legal Company Name: ABC Packaging Pvt Ltd',
      'Registration Number: SYN-REG-ABC-2026-001',
      'Issue Date: 1 March 2024',
    ].join('\n');
    const fields = extractFieldsFromPages(
      [{ pageNumber: 1, rawText: text, normalizedText: text, isUnreadable: false }],
      DetectedDocumentType.BUSINESS_REGISTRATION,
    );
    const company = fields.find((field) => field.fieldKey === ExtractedFieldKey.LEGAL_COMPANY_NAME);
    expect(company).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      value: 'ABC Packaging Pvt Ltd',
      pageNumber: 1,
    });
  });

  it('validates structured LLM output and downgrades unsupported extracted values', () => {
    const validated = validateAndNormalizeLlmExtraction(
      {
        documentType: 'business_registration',
        fields: {
          companyName: {
            value: 'ABC Packaging Pvt Ltd',
            status: 'extracted',
            evidence: { page: 1, text: 'Legal Company Name: ABC Packaging Pvt Ltd' },
          },
          registrationNumber: {
            value: 'SYN-REG-ABC-2026-001',
            status: 'extracted',
            evidence: { page: 9, text: 'Registration Number: SYN-REG-ABC-2026-001' },
          },
          issueDate: {
            value: '04/05/2026',
            status: 'extracted',
            evidence: { page: 1, text: 'Issue Date: 04/05/2026' },
          },
        },
      },
      'doc-synthetic-unit',
      1,
    );

    expect(validated.isVerified).toBe(false);
    expect(validated.fields.companyName.status).toBe('extracted');
    expect(validated.fields.registrationNumber.status).toBe('uncertain');
    expect(validated.fields.issueDate.status).toBe('uncertain');
    expect(validated.fields.tradingName.status).toBe('missing');
  });

  it('selects a specific prompt version and rejects unknown versions', async () => {
    const registry = createDefaultPromptRegistry();
    const v2 = {
      ...registry.getActive('document_classification'),
      version: '2.0.0',
      description: 'Synthetic classification prompt v2',
    };
    registry.register(v2, { activate: false });

    const mockProvider: LlmProvider = {
      name: 'mock-llm',
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          documentType: 'business_registration',
          confidence: 'high',
          evidence: [{ documentId: 'doc-1', page: 1, excerpt: 'Certificate of Incorporation' }],
          insufficientEvidence: false,
          notes: null,
        }),
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      }),
    };
    const llmService = new LlmService(mockProvider, { maxRetries: 0, sleepFn: noopSleep });

    const selected = await executeVersionedPrompt(
      llmService,
      'document_classification',
      {
        documentId: 'doc-1',
        originalFilename: 'registration.pdf',
        text: 'Certificate of Incorporation',
      },
      { registry, promptId: 'docverify.document_classification', version: '2.0.0' },
    );
    expect(selected.trace.promptVersion).toBe('2.0.0');

    const active = await executeVersionedPrompt(
      llmService,
      'document_classification',
      {
        documentId: 'doc-1',
        originalFilename: 'registration.pdf',
        text: 'Certificate of Incorporation',
      },
      { registry },
    );
    expect(active.trace.promptVersion).toBe('1.0.0');

    await expect(
      executeVersionedPrompt(
        llmService,
        'document_classification',
        {
          documentId: 'doc-1',
          originalFilename: 'registration.pdf',
          text: 'Certificate of Incorporation',
        },
        { registry, promptId: 'docverify.document_classification', version: '9.9.9' },
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('validates checklist verification output and rejects incomplete payloads', () => {
    const valid = checklistVerificationOutputSchema.safeParse({
      items: [
        {
          itemId: 'chk-1',
          suggestedStatus: 'needs_review',
          rationale: 'Document present; human review required.',
          evidence: [{ documentId: 'doc-1', page: 1, excerpt: 'Insurance certificate' }],
        },
      ],
      advisoryOnly: true,
    });
    expect(valid.success).toBe(true);

    const invalid = checklistVerificationOutputSchema.safeParse({
      items: [{ itemId: 'chk-1', suggestedStatus: 'approved' }],
      advisoryOnly: false,
    });
    expect(invalid.success).toBe(false);
  });

  it('calculates deterministic verification findings for missing and inconsistent packets', () => {
    const findings = runDeterministicVerification({
      supplierId: 'sup-unit',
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
              value: 'Different Legal Name Ltd',
              normalizedValue: 'Different Legal Name Ltd',
              pageNumber: 1,
              evidenceExcerpt: 'Legal Company Name: Different Legal Name Ltd',
              ambiguityReason: null,
            },
          ],
        },
      ],
    });

    expect(findings.some((finding) => finding.status === 'MISSING')).toBe(true);
    expect(findings.some((finding) => finding.status === 'FAIL')).toBe(true);
  });

  it('generates evidence citations and strips unsupported LLM citations', async () => {
    const verificationReport: SupplierVerificationReport = {
      supplierId: 'sup-cite',
      generatedAt: '2026-12-19T00:00:00.000Z',
      advisoryOnly: true,
      humanDecisionRequired: true,
      summary: {
        pass: 0,
        fail: 1,
        needsReview: 0,
        missing: 0,
        notApplicable: 0,
        deterministicFindings: 1,
        aiInterpretations: 0,
      },
      deterministicFindings: [
        {
          findingId: 'rule.legal_name_consistency',
          code: 'LEGAL_NAME_CONSISTENCY',
          title: 'Legal company name consistency',
          status: 'FAIL',
          origin: 'DETERMINISTIC_RULE',
          explanation: 'Name mismatch',
          discrepancies: [],
          sources: [
            {
              sourceKind: 'SUPPLIER_DOCUMENT',
              sourceId: 'doc-reg',
              title: 'business-registration.pdf',
              pageNumber: 1,
              excerpt: 'Legal Company Name: ABC Packaging Pvt Ltd',
            },
          ],
        },
      ],
      checklistEvaluations: [],
      promptTrace: null,
    };

    const mockProvider: LlmProvider = {
      name: 'mock-llm',
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          explanation: 'The extracted legal name is ABC Packaging Pvt Ltd.',
          citations: [
            { documentId: 'doc-reg', page: 1, excerpt: 'Legal Company Name: ABC Packaging Pvt Ltd' },
            { documentId: 'invented-doc', page: 2, excerpt: 'Invented citation' },
          ],
          insufficientEvidence: false,
          reviewerActionRequired: true,
        }),
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      }),
    };

    const report = await buildEvidenceLinkedReviewReport(
      {
        supplierId: 'sup-cite',
        verificationReport,
        humanDecisionsCount: 0,
        comparisonRows: [],
      },
      { llmService: new LlmService(mockProvider, { maxRetries: 0, sleepFn: noopSleep }) },
    );

    expect(report.aiExplanation.citations).toHaveLength(1);
    expect(report.aiExplanation.citations[0]).toMatchObject({
      sourceId: 'doc-reg',
      pageNumber: 1,
    });
  });

  it('creates a sanitized audit payload for AI execution records', () => {
    const record = buildAiExecutionRecordData({
      supplierId: 'sup-audit',
      documentId: 'doc-audit',
      actorId: 'rev-1',
      operationType: 'supplier_field_extraction',
      modelProvider: 'mock-llm',
      modelName: 'gpt-4o-mini',
      modelConfig: { apiKey: 'sk-should-not-persist', temperature: 0 },
      promptId: 'docverify.supplier_field_extraction',
      promptVersion: '1.0.0',
      retrievedSources: [{ sourceId: 'doc-audit', title: 'business-registration.pdf', pageNumber: 1 }],
      status: 'COMPLETED',
      durationMs: 12.4,
      errorMessage: 'Bearer sk-should-not-persist failed',
    });

    expect(record.promptVersion).toBe('1.0.0');
    expect(record.durationMs).toBe(12);
    expect(JSON.stringify(record.modelConfig)).not.toContain('sk-should-not-persist');
    expect(record.errorMessage).not.toContain('sk-should-not-persist');
    expect(sanitizeAiAuditPayload({ rawText: 'secret packet text', temperature: 0 })).toEqual({
      temperature: 0,
    });
  });

  it('filters retrieval to approved, active, workspace-scoped, supplier-isolated chunks', async () => {
    const embeddingProvider = new LocalDeterministicEmbeddingProvider(128);
    const vectorStore = new InMemoryVectorStore();
    const records = [
      {
        id: 'guidance',
        supplierId: null as string | null,
        content: 'Insurance certificate public liability coverage guidance',
        approved: true,
      },
      {
        id: 'sup-a',
        supplierId: 'supplier-a',
        content: 'ABC Packaging insurance certificate coverage amount',
        approved: true,
      },
      {
        id: 'sup-b',
        supplierId: 'supplier-b',
        content: 'Other supplier insurance certificate coverage amount',
        approved: true,
      },
      {
        id: 'draft',
        supplierId: null as string | null,
        content: 'Draft unapproved insurance guidance',
        approved: false,
      },
    ];
    const vectors = await embeddingProvider.embed(records.map((record) => record.content));
    await vectorStore.upsertPoints(
      records.map((record, index) => ({
        id: record.id,
        vector: vectors[index],
        payload: {
          workspaceId: 'ws-main',
          supplierId: record.supplierId,
          sourceId: record.id,
          sourceTitle: record.id,
          sourceVersion: '1.0',
          effectiveDate: '2026-01-01T00:00:00.000Z',
          documentType: 'INSURANCE_CERTIFICATE',
          pageNumber: 1,
          checklistItemId: 'chk-ins',
          chunkIndex: 0,
          content: record.content,
          isApproved: record.approved,
          isActive: true,
        },
      })),
    );

    const service = new SemanticRetrievalService({
      embeddingProvider,
      vectorStore,
      defaultMinSimilarity: 0.05,
    });
    const result = await service.retrieve({
      workspaceId: 'ws-main',
      supplierId: 'supplier-a',
      query: 'insurance certificate coverage',
    });

    const sourceIds = result.chunks.map((chunk) => chunk.sourceId);
    expect(sourceIds).toContain('guidance');
    expect(sourceIds).toContain('sup-a');
    expect(sourceIds).not.toContain('sup-b');
    expect(sourceIds).not.toContain('draft');
  });
});
