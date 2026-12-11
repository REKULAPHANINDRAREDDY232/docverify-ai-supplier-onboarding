import { chunkPages } from '../../src/rag/chunker';
import {
  LocalDeterministicEmbeddingProvider,
  OpenAiCompatibleEmbeddingProvider,
} from '../../src/rag/embeddingProvider';
import { retrieveKnowledge } from '../../src/rag/knowledgeBaseService';
import {
  InMemoryVectorStore,
  QdrantVectorStore,
  type KnowledgeChunkPayload,
} from '../../src/rag/vectorStore';

describe('RAG knowledge base (US-08)', () => {
  it('splits multi-page guidance documents into meaningful chunks while preserving page numbers', () => {
    const chunks = chunkPages(
      [
        {
          pageNumber: 1,
          text: [
            'Business Registration Verification Policy: Reviewers must confirm the legal company name and registration number.',
            'Bank Confirmation Guidance: The account holder name on the bank letter must match the legal company name.',
          ].join('\n\n'),
        },
        {
          pageNumber: 2,
          text: 'Insurance Certificate Guidance: Minimum public liability coverage must be USD 2,000,000 and the policy must not be expired.',
        },
      ],
      { maxChunkChars: 140, overlapChars: 20 },
    );

    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks[0].pageNumber).toBe(1);
    expect(chunks[chunks.length - 1].pageNumber).toBe(2);
    expect(chunks.every((c, idx) => c.chunkIndex === idx)).toBe(true);
    expect(chunks.every((c) => c.contentHash.length === 64)).toBe(true);
  });

  it('retrieves only approved, active sources isolated by workspaceId with full source metadata', async () => {
    const embedder = new LocalDeterministicEmbeddingProvider(128);
    const store = new InMemoryVectorStore();

    const texts = [
      'Insurance certificate must show minimum coverage amount of USD 5,000,000 and valid expiry date.',
      'Draft unapproved insurance policy memo mentioning USD 5,000,000 coverage.',
      'Deactivated legacy 2023 insurance policy mentioning USD 5,000,000 coverage.',
      'Workspace B private insurance policy mentioning USD 5,000,000 coverage.',
    ];
    const vectors = await embedder.embed(texts);

    const basePayload = (
      overrides: Partial<KnowledgeChunkPayload>,
    ): KnowledgeChunkPayload => ({
      workspaceId: 'workspace-a',
      sourceId: 'src-approved-v2',
      sourceTitle: 'Supplier Onboarding Policy',
      sourceVersion: '2.0',
      effectiveDate: '2026-01-01T00:00:00.000Z',
      documentType: 'INSURANCE_CERTIFICATE',
      pageNumber: 2,
      checklistItemId: 'chk-insurance-1',
      chunkIndex: 0,
      content: texts[0],
      isApproved: true,
      isActive: true,
      ...overrides,
    });

    await store.upsertPoints([
      { id: 'pt-1', vector: vectors[0], payload: basePayload({}) },
      {
        id: 'pt-2',
        vector: vectors[1],
        payload: basePayload({
          sourceId: 'src-unapproved',
          content: texts[1],
          isApproved: false,
        }),
      },
      {
        id: 'pt-3',
        vector: vectors[2],
        payload: basePayload({
          sourceId: 'src-deactivated-v1',
          sourceVersion: '1.0',
          content: texts[2],
          isActive: false,
        }),
      },
      {
        id: 'pt-4',
        vector: vectors[3],
        payload: basePayload({
          workspaceId: 'workspace-b',
          sourceId: 'src-other-workspace',
          content: texts[3],
        }),
      },
    ]);

    const hits = await retrieveKnowledge('minimum insurance coverage amount', {
      workspaceId: 'workspace-a',
      documentType: 'INSURANCE_CERTIFICATE',
      limit: 5,
      embeddingProvider: embedder,
      vectorStore: store,
    });

    expect(hits).toHaveLength(1);
    expect(hits[0].payload).toMatchObject({
      workspaceId: 'workspace-a',
      sourceId: 'src-approved-v2',
      sourceTitle: 'Supplier Onboarding Policy',
      sourceVersion: '2.0',
      effectiveDate: '2026-01-01T00:00:00.000Z',
      documentType: 'INSURANCE_CERTIFICATE',
      pageNumber: 2,
      checklistItemId: 'chk-insurance-1',
    });

    // Deactivating the source immediately removes it from retrieval while preserving it
    await store.setSourceStatus('src-approved-v2', { isActive: false });
    const afterDeactivation = await retrieveKnowledge('minimum insurance coverage amount', {
      workspaceId: 'workspace-a',
      embeddingProvider: embedder,
      vectorStore: store,
    });
    expect(afterDeactivation).toHaveLength(0);
  });

  it('sends workspace, approval, and active filters to Qdrant REST API', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ result: [] }),
    });

    const qdrant = new QdrantVectorStore({
      baseUrl: 'http://qdrant.local:6333',
      collection: 'docverify_test',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    await qdrant.search(
      [0.1, 0.2, 0.3],
      {
        workspaceId: 'ws-1',
        onlyApproved: true,
        onlyActive: true,
        documentType: 'BANK_CONFIRMATION',
        checklistItemId: 'chk-bank',
      },
      5,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://qdrant.local:6333/collections/docverify_test/points/search');
    const body = JSON.parse(String(init.body));
    expect(body.filter.must).toEqual(
      expect.arrayContaining([
        { key: 'workspaceId', match: { value: 'ws-1' } },
        { key: 'isApproved', match: { value: true } },
        { key: 'isActive', match: { value: true } },
        { key: 'documentType', match: { value: 'BANK_CONFIRMATION' } },
        { key: 'checklistItemId', match: { value: 'chk-bank' } },
      ]),
    );
  });

  it('redacts API keys if OpenAI-compatible embedding provider returns an error', async () => {
    const secret = 'sk-synthetic-embed-secret-987654';
    const fetchMock = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => `Invalid key Bearer ${secret}`,
    });

    const provider = new OpenAiCompatibleEmbeddingProvider({
      apiKey: secret,
      baseUrl: 'https://api.example.test/v1',
      model: 'text-embedding-3-small',
      dimensions: 256,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    let errMessage = '';
    try {
      await provider.embed(['synthetic policy text']);
    } catch (err) {
      errMessage = err instanceof Error ? err.message : '';
    }
    expect(errMessage).toContain('401');
    expect(errMessage).not.toContain(secret);
  });
});
