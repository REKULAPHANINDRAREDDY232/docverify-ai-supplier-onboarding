import { UserRole } from '@prisma/client';
import { AppError } from '../../src/middleware/errorHandler';
import { LocalDeterministicEmbeddingProvider } from '../../src/rag/embeddingProvider';
import { SemanticRetrievalService } from '../../src/rag/retrievalService';
import { InMemoryVectorStore, type KnowledgeChunkPayload } from '../../src/rag/vectorStore';

async function seedStore() {
  const embeddingProvider = new LocalDeterministicEmbeddingProvider(128);
  const vectorStore = new InMemoryVectorStore();

  const records: Array<{ id: string; payload: KnowledgeChunkPayload }> = [
    {
      id: 'chunk-ins-v2',
      payload: {
        workspaceId: 'ws-main',
        supplierId: null,
        sourceId: 'src-ins-v2',
        sourceTitle: 'Insurance Verification Policy',
        sourceVersion: '2.0',
        effectiveDate: '2026-01-01T00:00:00.000Z',
        documentType: 'INSURANCE_CERTIFICATE',
        pageNumber: 3,
        checklistItemId: 'chk-insurance',
        chunkIndex: 0,
        content:
          'Suppliers must provide a valid insurance certificate showing at least USD 5,000,000 public liability coverage and a future expiry date.',
        isApproved: true,
        isActive: true,
      },
    },
    {
      id: 'chunk-bank-v1',
      payload: {
        workspaceId: 'ws-main',
        supplierId: null,
        sourceId: 'src-bank-v1',
        sourceTitle: 'Bank Confirmation Checklist Guidance',
        sourceVersion: '1.0',
        effectiveDate: '2026-01-01T00:00:00.000Z',
        documentType: 'BANK_CONFIRMATION',
        pageNumber: 1,
        checklistItemId: 'chk-bank',
        chunkIndex: 0,
        content:
          'Bank confirmation letters must clearly state the bank account holder name matching the supplier legal company name.',
        isApproved: true,
        isActive: true,
      },
    },
    {
      id: 'chunk-supplier-1',
      payload: {
        workspaceId: 'ws-main',
        supplierId: 'sup-1',
        sourceId: 'doc-sup-1',
        sourceTitle: 'Supplier One Insurance PDF',
        sourceVersion: '1.0',
        effectiveDate: '2026-02-01T00:00:00.000Z',
        documentType: 'INSURANCE_CERTIFICATE',
        pageNumber: 2,
        checklistItemId: null,
        chunkIndex: 0,
        content:
          'Supplier One holds USD 5,000,000 public liability insurance coverage valid until 2027-12-31.',
        isApproved: true,
        isActive: true,
      },
    },
    {
      id: 'chunk-supplier-2',
      payload: {
        workspaceId: 'ws-main',
        supplierId: 'sup-2',
        sourceId: 'doc-sup-2',
        sourceTitle: 'Supplier Two Confidential Bank Letter',
        sourceVersion: '1.0',
        effectiveDate: '2026-02-01T00:00:00.000Z',
        documentType: 'BANK_CONFIRMATION',
        pageNumber: 1,
        checklistItemId: null,
        chunkIndex: 0,
        content:
          'Supplier Two bank account holder name is Beta Precision GmbH with IBAN synthetic reference.',
        isApproved: true,
        isActive: true,
      },
    },
    {
      id: 'chunk-unapproved',
      payload: {
        workspaceId: 'ws-main',
        supplierId: null,
        sourceId: 'src-draft',
        sourceTitle: 'Unapproved Draft Policy',
        sourceVersion: '0.1',
        effectiveDate: '2026-01-01T00:00:00.000Z',
        documentType: 'INSURANCE_CERTIFICATE',
        pageNumber: 1,
        checklistItemId: 'chk-insurance',
        chunkIndex: 0,
        content: 'Draft unapproved insurance certificate public liability coverage guidance.',
        isApproved: false,
        isActive: true,
      },
    },
  ];

  const vectors = await embeddingProvider.embed(records.map((r) => r.payload.content));
  await vectorStore.upsertPoints(
    records.map((r, i) => ({
      id: r.id,
      vector: vectors[i],
      payload: r.payload,
    })),
  );

  const service = new SemanticRetrievalService({
    embeddingProvider,
    vectorStore,
    defaultTopK: 5,
    defaultMinSimilarity: 0.15,
  });

  return { service, vectorStore };
}

describe('Semantic retrieval service (US-05, US-08, US-10)', () => {
  it('retrieves relevant approved checklist guidance with traceable source metadata', async () => {
    const { service } = await seedStore();

    const result = await service.retrieveForChecklistVerification({
      workspaceId: 'ws-main',
      checklistItemId: 'chk-insurance',
      checklistCriteria: 'public liability insurance certificate coverage expiry date',
      documentType: 'INSURANCE_CERTIFICATE',
      sourceVersion: '2.0',
      topK: 3,
    });

    expect(result.status).toBe('found');
    expect(result.hasSufficientContext).toBe(true);
    expect(result.chunks).toHaveLength(1);
    expect(result.chunks[0]).toMatchObject({
      sourceId: 'src-ins-v2',
      sourceTitle: 'Insurance Verification Policy',
      sourceVersion: '2.0',
      pageNumber: 3,
      documentType: 'INSURANCE_CERTIFICATE',
      checklistItemId: 'chk-insurance',
    });
  });

  it('filters out irrelevant queries via similarity threshold and handles empty results cleanly', async () => {
    const { service } = await seedStore();

    const irrelevant = await service.retrieve({
      workspaceId: 'ws-main',
      query: 'quantum astronomy telescope orbital mechanics',
      minSimilarity: 0.25,
    });

    expect(irrelevant.status).toBe('empty');
    expect(irrelevant.hasSufficientContext).toBe(false);
    expect(irrelevant.chunks).toEqual([]);
    expect(irrelevant.message).toContain('similarity threshold');

    const blank = await service.retrieve({ workspaceId: 'ws-main', query: '   ' });
    expect(blank.status).toBe('empty');
    expect(blank.hasSufficientContext).toBe(false);
  });

  it('enforces cross-supplier isolation and blocks unauthorized SUPPLIER_CONTACT queries', async () => {
    const { service } = await seedStore();

    // Reviewer querying sup-1 gets sup-1 + shared workspace guidance, NEVER sup-2
    const sup1Result = await service.retrieveForSupplierQa(
      { role: UserRole.REVIEWER, supplierId: null },
      {
        workspaceId: 'ws-main',
        supplierId: 'sup-1',
        question: 'bank account holder name Beta Precision',
        minSimilarity: 0.05,
      },
    );

    expect(sup1Result.chunks.every((c) => c.supplierId !== 'sup-2')).toBe(true);

    // SUPPLIER_CONTACT for sup-1 cannot query sup-2
    await expect(
      service.retrieveForSupplierQa(
        { role: UserRole.SUPPLIER_CONTACT, supplierId: 'sup-1' },
        {
          workspaceId: 'ws-main',
          supplierId: 'sup-2',
          question: 'bank account holder name',
        },
      ),
    ).rejects.toMatchObject({
      statusCode: 403,
    } satisfies Partial<AppError>);

    // Cross-workspace query returns empty
    const otherWorkspace = await service.retrieve({
      workspaceId: 'ws-other',
      query: 'insurance certificate public liability coverage',
    });
    expect(otherWorkspace.status).toBe('empty');
  });

  it('keeps supplier packet chunks that lexically match the question even if cosine similarity is below 0.15', async () => {
    const embeddingProvider = new LocalDeterministicEmbeddingProvider(256);
    const vectorStore = new InMemoryVectorStore();
    const content =
      'SYNTHETIC TEST DOCUMENT - PAGE 2\nRegistration Number: SYN-REG-ABC-2026-001\nIssue Date: 2024-03-01';
    const [vector] = await embeddingProvider.embed([content]);
    await vectorStore.upsertPoints([
      {
        id: 'doc-a01-reg-p2',
        vector,
        payload: {
          workspaceId: 'ws-eval',
          supplierId: 'supplier-a01',
          sourceId: 'doc-a01-reg',
          sourceTitle: 'business-registration.pdf',
          sourceVersion: '1.0',
          effectiveDate: '2026-12-19T00:00:00.000Z',
          documentType: 'BUSINESS_REGISTRATION',
          pageNumber: 2,
          checklistItemId: null,
          chunkIndex: 1,
          content,
          isApproved: true,
          isActive: true,
        },
      },
    ]);
    const service = new SemanticRetrievalService({
      embeddingProvider,
      vectorStore,
      defaultMinSimilarity: 0.15,
    });

    const result = await service.retrieve({
      workspaceId: 'ws-eval',
      supplierId: 'supplier-a01',
      query: 'What is the supplier registration number?',
      topK: 5,
    });

    expect(result.chunks.some((chunk) => chunk.sourceId === 'doc-a01-reg' && chunk.pageNumber === 2)).toBe(
      true,
    );
  });
});
