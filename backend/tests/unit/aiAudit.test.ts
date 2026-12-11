import { AiExecutionStatus } from '@prisma/client';
import {
  buildAiExecutionRecordData,
  sanitizeAiAuditPayload,
} from '../../src/services/aiAuditService';

describe('AI execution history & audit logging (US-09)', () => {
  it('redacts API keys/tokens and strips raw sensitive document text from audit payloads', () => {
    const secret = 'sk-synthetic-audit-secret-999999';
    const sanitized = sanitizeAiAuditPayload({
      temperature: 0,
      maxTokens: 1500,
      apiKey: secret,
      authorization: `Bearer ${secret}`,
      rawText: 'Sensitive supplier bank statement text that must not be stored',
      documentText: 'Another raw text blob',
      note: `Request used Bearer ${secret}`,
    });

    expect(sanitized).toEqual({
      temperature: 0,
      maxTokens: 1500,
      note: 'Request used Bearer [REDACTED]',
    });
    expect(JSON.stringify(sanitized)).not.toContain(secret);
    expect(JSON.stringify(sanitized)).not.toContain('Sensitive supplier');
  });

  it('builds a complete immutable AI execution record with model, prompt version, sources, duration, and sanitized error', () => {
    const secret = 'sk-leak-attempt-12345678';
    const record = buildAiExecutionRecordData({
      supplierId: 'sup-audit-1',
      documentId: 'doc-audit-1',
      reviewActionId: 'rev-act-1',
      actorId: 'user-rev-1',
      operationType: 'supplier_field_extraction',
      modelProvider: 'openai_compatible',
      modelName: 'gpt-4o-mini',
      modelConfig: { model: 'gpt-4o-mini', temperature: 0, maxTokens: 1500 },
      promptId: 'docverify.supplier_field_extraction',
      promptVersion: '1.0.0',
      embeddingModel: 'local_deterministic',
      retrievedSources: [
        { sourceId: 'policy-1', version: '2.0', title: 'Onboarding Policy', pageNumber: 3 },
      ],
      status: AiExecutionStatus.FALLBACK,
      durationMs: 412.6,
      errorCode: 'TIMEOUT',
      errorMessage: `Provider timed out with key ${secret}`,
      reviewerCorrections: { correctedFields: ['legalName'] },
    });

    expect(record).toMatchObject({
      supplierId: 'sup-audit-1',
      documentId: 'doc-audit-1',
      reviewActionId: 'rev-act-1',
      operationType: 'supplier_field_extraction',
      modelProvider: 'openai_compatible',
      modelName: 'gpt-4o-mini',
      promptId: 'docverify.supplier_field_extraction',
      promptVersion: '1.0.0',
      embeddingModel: 'local_deterministic',
      status: AiExecutionStatus.FALLBACK,
      durationMs: 413,
      errorCode: 'TIMEOUT',
    });
    expect(record.errorMessage).not.toContain(secret);
    expect(record.retrievedSources).toEqual([
      { sourceId: 'policy-1', version: '2.0', title: 'Onboarding Policy', pageNumber: 3 },
    ]);
  });
});
