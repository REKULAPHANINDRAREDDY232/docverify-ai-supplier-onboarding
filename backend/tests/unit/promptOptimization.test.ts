import {
  PROMPT_CONFIGURATIONS,
  createDefaultPromptRegistry,
  createPromptRegistryForConfiguration,
} from '../../src/prompts';
import { EXPERIMENT_PROMPTS } from '../../src/prompts/configurations';
import { llmDocumentExtractionSchema } from '../../src/llm/documentExtractionSchema';
import {
  optimizedExtractionOutputSchema,
  supplierFieldExtractionPromptV11,
  supplierFieldExtractionPromptV12,
} from '../../src/prompts/definitions/experiment';
import { selectBestConfiguration } from '../../src/evaluation/prompt-optimization/select';
import type { ConfigurationRunResult } from '../../src/evaluation/prompt-optimization/types';

function metric(value: number, display = `${(value * 100).toFixed(2)}%`) {
  return { value, applicable: true, display };
}

function fakeRun(
  id: 'A' | 'B' | 'C',
  scores: { extraction: number; classification: number; f1: number; recall: number; faith: number; time: number },
): ConfigurationRunResult {
  return {
    configuration: PROMPT_CONFIGURATIONS[id],
    metrics: {
      extractionAccuracy: metric(scores.extraction),
      classificationAccuracy: metric(scores.classification),
      verificationPrecision: metric(scores.f1),
      verificationRecall: metric(scores.f1),
      verificationF1: metric(scores.f1),
      retrievalRecallAtK: metric(scores.recall),
      faithfulness: metric(scores.faith),
      processingTimeMs: { value: scores.time, applicable: true, display: `${scores.time} ms` },
      cost: { available: false, value: null, display: 'unavailable', reason: 'test' },
    },
    llmInvoked: false,
    llmCallCount: 0,
    promptVersions: {},
    caseIds: { documents: ['doc-1'], scenarios: ['SCN-A01'], questions: ['q-1'] },
    tokenUsage: { available: false, inputTokens: null, outputTokens: null },
    notes: [],
  };
}

describe('Prompt optimization experiment configuration', () => {
  it('registers baseline, few-shot, and optimized prompts as separate versions', () => {
    const registry = createDefaultPromptRegistry();
    expect(registry.getActive('supplier_field_extraction').version).toBe('1.0.0');
    expect(registry.getVersion('docverify.supplier_field_extraction', '1.1.0')?.definition.version).toBe(
      '1.1.0',
    );
    expect(registry.getVersion('docverify.supplier_field_extraction', '1.2.0')?.definition.version).toBe(
      '1.2.0',
    );
    expect(EXPERIMENT_PROMPTS).toHaveLength(10);
  });

  it('activates only the requested configuration versions', () => {
    const fewShot = createPromptRegistryForConfiguration('B');
    const optimized = createPromptRegistryForConfiguration('C');
    expect(fewShot.getActive('document_classification').version).toBe('1.1.0');
    expect(optimized.getActive('supplier_document_qa').version).toBe('1.2.0');
    expect(PROMPT_CONFIGURATIONS.B.retrieval.topK).toBe(PROMPT_CONFIGURATIONS.A.retrieval.topK);
    expect(PROMPT_CONFIGURATIONS.C.retrieval.topK).not.toBe(PROMPT_CONFIGURATIONS.A.retrieval.topK);
  });

  it('keeps the few-shot extraction schema unchanged and tightens optimized validation', () => {
    expect(supplierFieldExtractionPromptV11.outputSchema).toBe(llmDocumentExtractionSchema);
    expect(supplierFieldExtractionPromptV12.outputSchema).toBe(optimizedExtractionOutputSchema);
    const missingEvidence = optimizedExtractionOutputSchema.safeParse({
      documentType: 'business_registration',
      fields: {
        companyName: {
          value: 'Northwind Components Ltd',
          status: 'extracted',
          evidence: { page: null, text: null },
        },
      },
    });
    expect(missingEvidence.success).toBe(false);
  });

  it('does not request hidden chain-of-thought reasoning', () => {
    for (const prompt of EXPERIMENT_PROMPTS) {
      const text = `${prompt.taskInstructions}\n${prompt.systemPrompt}`.toLowerCase();
      expect(text).not.toMatch(/step by step|chain[- ]of[- ]thought reasoning|think silently/);
      expect(prompt.taskInstructions.toLowerCase()).toContain('do not include hidden reasoning');
    }
  });

  it('selects the configuration with the best measured score and does not assume C wins', () => {
    const selected = selectBestConfiguration([
      fakeRun('A', {
        extraction: 0.9,
        classification: 0.9,
        f1: 0.9,
        recall: 0.9,
        faith: 0.9,
        time: 100,
      }),
      fakeRun('B', {
        extraction: 0.8,
        classification: 0.8,
        f1: 0.8,
        recall: 0.8,
        faith: 0.8,
        time: 90,
      }),
      fakeRun('C', {
        extraction: 0.7,
        classification: 0.7,
        f1: 0.7,
        recall: 0.95,
        faith: 0.7,
        time: 80,
      }),
    ]);
    expect(selected.selectedId).toBe('A');
  });

  it('keeps the baseline configuration when quality metrics tie and processing-time differences are not material', () => {
    const selected = selectBestConfiguration([
      fakeRun('A', {
        extraction: 1,
        classification: 1,
        f1: 0.45,
        recall: 0.91,
        faith: 0.94,
        time: 1000,
      }),
      fakeRun('B', {
        extraction: 1,
        classification: 1,
        f1: 0.45,
        recall: 0.91,
        faith: 0.94,
        time: 990,
      }),
      fakeRun('C', {
        extraction: 1,
        classification: 1,
        f1: 0.45,
        recall: 0.91,
        faith: 0.94,
        time: 980,
      }),
    ]);
    expect(selected.selectedId).toBe('A');
  });
});
