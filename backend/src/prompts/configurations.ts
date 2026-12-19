import { PromptRegistry } from './registry';
import { ALL_DEFAULT_PROMPTS } from './definitions';
import { FEW_SHOT_PROMPTS, OPTIMIZED_PROMPTS } from './definitions/experiment';
import type { PromptDefinition } from './types';

export type PromptConfigurationId = 'A' | 'B' | 'C';

export interface PromptConfiguration {
  id: PromptConfigurationId;
  name: string;
  description: string;
  promptVersion: string;
  retrieval: {
    chunkSize: number;
    chunkOverlap: number;
    topK: number;
    checklistTopK: number;
    minSimilarity: number;
  };
  outputValidation: 'baseline_schema' | 'unchanged_schema' | 'strict_evidence_schema';
  fewShotExamples: boolean;
}

export const PROMPT_CONFIGURATIONS: Record<PromptConfigurationId, PromptConfiguration> = {
  A: {
    id: 'A',
    name: 'Baseline',
    description: 'Existing zero-shot prompt, existing structured output schema, current retrieval settings.',
    promptVersion: '1.0.0',
    retrieval: {
      chunkSize: 800,
      chunkOverlap: 120,
      topK: 5,
      checklistTopK: 3,
      minSimilarity: 0.15,
    },
    outputValidation: 'baseline_schema',
    fewShotExamples: false,
  },
  B: {
    id: 'B',
    name: 'Few-shot',
    description:
      'Synthetic few-shot examples for extraction and verification. Output schema and retrieval settings stay the same as baseline.',
    promptVersion: '1.1.0',
    retrieval: {
      chunkSize: 800,
      chunkOverlap: 120,
      topK: 5,
      checklistTopK: 3,
      minSimilarity: 0.15,
    },
    outputValidation: 'unchanged_schema',
    fewShotExamples: true,
  },
  C: {
    id: 'C',
    name: 'Optimized',
    description:
      'Improved task instructions, explicit evidence requirements, missing-information handling, stricter output validation, and tuned RAG chunk size and top-K.',
    promptVersion: '1.2.0',
    retrieval: {
      chunkSize: 500,
      chunkOverlap: 80,
      topK: 8,
      checklistTopK: 5,
      minSimilarity: 0.15,
    },
    outputValidation: 'strict_evidence_schema',
    fewShotExamples: false,
  },
};

export const EXPERIMENT_PROMPTS = [...FEW_SHOT_PROMPTS, ...OPTIMIZED_PROMPTS];

export function registerExperimentPrompts(registry: PromptRegistry): void {
  for (const prompt of EXPERIMENT_PROMPTS) {
    registry.register(prompt as PromptDefinition<unknown, unknown>, { activate: false });
  }
}

export function createPromptRegistryForConfiguration(
  configurationId: PromptConfigurationId,
): PromptRegistry {
  const registry = new PromptRegistry();
  for (const prompt of ALL_DEFAULT_PROMPTS) {
    registry.register(prompt as PromptDefinition<unknown, unknown>, { activate: true });
  }
  registerExperimentPrompts(registry);

  const configuration = PROMPT_CONFIGURATIONS[configurationId];
  if (configuration.promptVersion === '1.0.0') {
    return registry;
  }

  const prompts = configurationId === 'B' ? FEW_SHOT_PROMPTS : OPTIMIZED_PROMPTS;
  for (const prompt of prompts) {
    registry.activate(prompt.promptId, prompt.version);
  }
  return registry;
}
