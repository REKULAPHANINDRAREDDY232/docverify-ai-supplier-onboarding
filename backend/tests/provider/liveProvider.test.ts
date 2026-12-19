import { OpenAiCompatibleLlmProvider } from '../../src/llm/openaiCompatibleProvider';
import { LlmService } from '../../src/llm/llmClient';
import { extractDocumentWithLlm } from '../../src/llm/documentExtractionLlmService';
import { OpenAiCompatibleEmbeddingProvider } from '../../src/rag/embeddingProvider';

const runLiveLlm = process.env.RUN_PROVIDER_TESTS === 'true' && Boolean(process.env.LLM_API_KEY?.trim());
const runLiveEmbeddings =
  process.env.RUN_PROVIDER_TESTS === 'true' && Boolean(process.env.EMBEDDING_API_KEY?.trim());

const describeLlm = runLiveLlm ? describe : describe.skip;
const describeEmbeddings = runLiveEmbeddings ? describe : describe.skip;

describe('Live provider integration (optional)', () => {
  it('skips live provider calls unless RUN_PROVIDER_TESTS and a provider key are set', () => {
    if (!runLiveLlm && !runLiveEmbeddings) {
      expect(process.env.LLM_PROVIDER).toBe('disabled');
    } else {
      expect(runLiveLlm || runLiveEmbeddings).toBe(true);
    }
  });
});

describeLlm('Live LLM provider extraction', () => {
  jest.setTimeout(60_000);

  it('extracts structured fields from synthetic document text with a real provider', async () => {
    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: process.env.LLM_API_KEY!.trim(),
      baseUrl: process.env.LLM_BASE_URL ?? 'https://api.openai.com/v1',
      model: process.env.LLM_MODEL ?? 'gpt-4o-mini',
      defaultTimeoutMs: 20_000,
    });
    const service = new LlmService(provider, { maxRetries: 1 });
    const result = await extractDocumentWithLlm(service, {
      documentId: 'doc-live-synthetic',
      originalFilename: 'business-registration.pdf',
      pages: [
        {
          pageNumber: 1,
          rawText:
            'Certificate of Incorporation\nLegal Company Name: ABC Packaging Pvt Ltd\nRegistration Number: SYN-REG-ABC-2026-001',
          normalizedText:
            'Certificate of Incorporation\nLegal Company Name: ABC Packaging Pvt Ltd\nRegistration Number: SYN-REG-ABC-2026-001',
          isUnreadable: false,
        },
      ],
    });

    expect(result.structured.isVerified).toBe(false);
    expect(result.structured.fields.companyName.value).toMatch(/ABC Packaging/i);
  });
});

describeEmbeddings('Live embedding provider', () => {
  jest.setTimeout(60_000);

  it('embeds synthetic checklist guidance without requiring production credentials in default test runs', async () => {
    const provider = new OpenAiCompatibleEmbeddingProvider({
      apiKey: process.env.EMBEDDING_API_KEY!.trim(),
      baseUrl: process.env.EMBEDDING_BASE_URL ?? 'https://api.openai.com/v1',
      model: process.env.EMBEDDING_MODEL ?? 'text-embedding-3-small',
      dimensions: Number(process.env.EMBEDDING_DIMENSIONS ?? 256),
    });
    const [vector] = await provider.embed([
      'Synthetic insurance certificate public liability coverage guidance',
    ]);
    expect(vector.length).toBeGreaterThan(0);
  });
});
