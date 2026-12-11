import { DetectedDocumentType, ExtractedFieldKey, ExtractedFieldStatus } from '@prisma/client';
import { extractDocumentWithLlm } from '../../src/llm/documentExtractionLlmService';
import { LlmService } from '../../src/llm/llmClient';
import { OpenAiCompatibleLlmProvider } from '../../src/llm/openaiCompatibleProvider';
import { LlmError, sanitizeLlmErrorText, type LlmProvider } from '../../src/llm/types';

const noopSleep = async () => {};

function makeFetchResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (key: string) => headers[key.toLowerCase()] ?? null,
    },
    text: async () => text,
  } as unknown as Response;
}

describe('LLM structured extraction service (US-04)', () => {
  it('extracts and validates structured supplier fields with document ID, page, and excerpt evidence', async () => {
    const mockProvider: LlmProvider = {
      name: 'mock-llm',
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          documentType: 'business_registration',
          fields: {
            companyName: {
              value: 'ABC Packaging Pvt Ltd',
              status: 'extracted',
              evidence: { page: 1, text: 'Legal Company Name: ABC Packaging Pvt Ltd' },
            },
            tradingName: {
              value: 'ABC Packaging',
              status: 'extracted',
              evidence: { page: 1, text: 'Trading Name: ABC Packaging' },
            },
            registrationNumber: {
              value: 'REG-2026-001',
              status: 'extracted',
              evidence: { page: 1, text: 'Registration No: REG-2026-001' },
            },
            issueDate: {
              value: '15 March 2026',
              status: 'extracted',
              evidence: { page: 1, text: 'Issue Date: 15 March 2026' },
            },
            expiryDate: {
              value: null,
              status: 'missing',
              evidence: null,
            },
            bankAccountHolder: {
              value: null,
              status: 'missing',
              evidence: null,
            },
            insuranceCoverageAmount: {
              value: null,
              status: 'unreadable',
              evidence: { page: 1, text: '[REDACTED]' },
              reason: 'Smudged scan area',
            },
          },
        }),
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
        usage: { promptTokens: 120, completionTokens: 85, totalTokens: 205 },
      }),
    };

    const service = new LlmService(mockProvider, { maxRetries: 2, sleepFn: noopSleep });
    const result = await extractDocumentWithLlm(service, {
      documentId: 'doc-synthetic-001',
      originalFilename: 'abc-registration.pdf',
      pages: [
        {
          pageNumber: 1,
          rawText: 'Legal Company Name: ABC Packaging Pvt Ltd\nRegistration No: REG-2026-001',
          normalizedText: 'Legal Company Name: ABC Packaging Pvt Ltd\nRegistration No: REG-2026-001',
          isUnreadable: false,
        },
      ],
    });

    expect(result.structured.isVerified).toBe(false);
    expect(result.structured.documentType).toBe('business_registration');
    expect(result.detectedDocumentType).toBe(DetectedDocumentType.BUSINESS_REGISTRATION);
    expect(result.structured.fields.companyName).toMatchObject({
      value: 'ABC Packaging Pvt Ltd',
      status: 'extracted',
      evidence: {
        documentId: 'doc-synthetic-001',
        page: 1,
        text: 'Legal Company Name: ABC Packaging Pvt Ltd',
      },
    });
    expect(result.structured.fields.issueDate).toMatchObject({
      value: '15 March 2026',
      normalizedValue: '2026-03-15',
      status: 'extracted',
    });
    expect(result.structured.fields.expiryDate).toMatchObject({
      value: null,
      status: 'missing',
    });
    expect(result.structured.fields.insuranceCoverageAmount).toMatchObject({
      value: null,
      status: 'unreadable',
    });

    const draftsByKey = new Map(result.fieldDrafts.map((d) => [d.fieldKey, d]));
    expect(draftsByKey.get(ExtractedFieldKey.REGISTRATION_NUMBER)?.status).toBe(
      ExtractedFieldStatus.EXTRACTED,
    );
  });

  it('downgrades invalid dates, invalid registration numbers, bad amounts, and out-of-range pages to uncertain', async () => {
    const mockProvider: LlmProvider = {
      name: 'mock-llm',
      complete: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          documentType: 'insurance_certificate',
          fields: {
            companyName: {
              value: 'Synthetic Logistics Corp',
              status: 'extracted',
              evidence: { page: 99, text: 'Synthetic Logistics Corp' }, // out of range
            },
            registrationNumber: {
              value: 'N/A', // no digits, invalid format
              status: 'extracted',
              evidence: { page: 1, text: 'Reg: N/A' },
            },
            issueDate: {
              value: '04/05/2026', // ambiguous DD/MM vs MM/DD
              status: 'extracted',
              evidence: { page: 1, text: 'Date: 04/05/2026' },
            },
            insuranceCoverageAmount: {
              value: 'Five million', // unparseable currency amount
              status: 'extracted',
              evidence: { page: 1, text: 'Coverage: Five million' },
            },
          },
        }),
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      }),
    };

    const service = new LlmService(mockProvider, { maxRetries: 0, sleepFn: noopSleep });
    const result = await extractDocumentWithLlm(service, {
      documentId: 'doc-synthetic-002',
      originalFilename: 'insurance.pdf',
      pages: [{ pageNumber: 1, rawText: '...', normalizedText: '...', isUnreadable: false }],
    });

    expect(result.structured.fields.companyName.status).toBe('uncertain');
    expect(result.structured.fields.companyName.evidence?.page).toBeNull();
    expect(result.structured.fields.registrationNumber.status).toBe('uncertain');
    expect(result.structured.fields.issueDate.status).toBe('uncertain');
    expect(result.structured.fields.issueDate.normalizedValue).toBeNull();
    expect(result.structured.fields.insuranceCoverageAmount.status).toBe('uncertain');

    // Maps uncertain -> AMBIGUOUS in Prisma drafts
    const issueDraft = result.fieldDrafts.find((d) => d.fieldKey === ExtractedFieldKey.ISSUE_DATE);
    expect(issueDraft?.status).toBe(ExtractedFieldStatus.AMBIGUOUS);
  });

  it('retries on invalid JSON and succeeds when a subsequent attempt returns valid fenced JSON', async () => {
    const completeMock = jest
      .fn()
      .mockResolvedValueOnce({
        content: 'not valid json {{{',
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      })
      .mockResolvedValueOnce({
        content:
          '```json\n{"documentType":"bank_confirmation","fields":{"bankAccountHolder":{"value":"Nordic Freight AB","status":"extracted","evidence":{"page":1,"text":"Account Holder: Nordic Freight AB"}}}}\n```',
        model: 'gpt-4o-mini',
        provider: 'mock-llm',
      });

    const service = new LlmService(
      { name: 'mock-llm', complete: completeMock },
      { maxRetries: 2, sleepFn: noopSleep },
    );

    const result = await extractDocumentWithLlm(service, {
      documentId: 'doc-synthetic-003',
      originalFilename: 'bank.pdf',
      pages: [{ pageNumber: 1, rawText: '...', normalizedText: '...', isUnreadable: false }],
    });

    expect(completeMock).toHaveBeenCalledTimes(2);
    expect(result.attempts).toBe(2);
    expect(result.structured.documentType).toBe('bank_confirmation');
    expect(result.structured.fields.bankAccountHolder.value).toBe('Nordic Freight AB');
  });

  it('handles HTTP 429 rate limits and 503 provider errors with bounded retries', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(
        makeFetchResponse(429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '1' }),
      )
      .mockResolvedValueOnce(makeFetchResponse(503, { error: { message: 'Service unavailable' } }))
      .mockResolvedValueOnce(
        makeFetchResponse(200, {
          model: 'gpt-4o-mini',
          choices: [
            {
              message: {
                content: JSON.stringify({ documentType: 'unknown', fields: {} }),
              },
            },
          ],
        }),
      );

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: 'sk-synthetic-secret-key-999999',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-4o-mini',
      defaultTimeoutMs: 5000,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const service = new LlmService(provider, { maxRetries: 2, sleepFn: noopSleep });
    const result = await extractDocumentWithLlm(service, {
      documentId: 'doc-synthetic-004',
      originalFilename: 'unknown.pdf',
      pages: [{ pageNumber: 1, rawText: 'notes', normalizedText: 'notes', isUnreadable: false }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.attempts).toBe(3);
    expect(result.structured.documentType).toBe('unknown');
  });

  it('handles timeouts and fails with TIMEOUT after exhausting retries', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    const fetchMock = jest.fn().mockRejectedValue(abortErr);

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: 'sk-synthetic-timeout-key-123456',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-4o-mini',
      defaultTimeoutMs: 50,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const service = new LlmService(provider, { maxRetries: 1, sleepFn: noopSleep });
    await expect(
      extractDocumentWithLlm(service, {
        documentId: 'doc-synthetic-005',
        originalFilename: 'slow.pdf',
        pages: [{ pageNumber: 1, rawText: 'text', normalizedText: 'text', isUnreadable: false }],
      }),
    ).rejects.toMatchObject({
      name: 'LlmError',
      code: 'TIMEOUT',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails fast on 401 auth errors and never exposes API keys in errors', async () => {
    const secretKey = 'sk-super-secret-synthetic-key-abcdef';
    const fetchMock = jest.fn().mockResolvedValue(
      makeFetchResponse(401, {
        error: { message: `Invalid API key provided: Bearer ${secretKey}` },
      }),
    );

    const provider = new OpenAiCompatibleLlmProvider({
      apiKey: secretKey,
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-4o-mini',
      defaultTimeoutMs: 5000,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const service = new LlmService(provider, { maxRetries: 2, sleepFn: noopSleep });

    let caught: unknown;
    try {
      await extractDocumentWithLlm(service, {
        documentId: 'doc-synthetic-006',
        originalFilename: 'auth.pdf',
        pages: [{ pageNumber: 1, rawText: 'text', normalizedText: 'text', isUnreadable: false }],
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(LlmError);
    expect((caught as LlmError).code).toBe('AUTH_ERROR');
    expect((caught as LlmError).message).not.toContain(secretKey);
    expect(fetchMock).toHaveBeenCalledTimes(1); // no retries on auth failure

    expect(sanitizeLlmErrorText(`Failed with Bearer ${secretKey}`, [secretKey])).not.toContain(
      secretKey,
    );
  });
});
