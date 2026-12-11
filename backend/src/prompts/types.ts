import type { z } from 'zod';
import type { LlmUsage } from '../llm/types';

export type PromptOperation =
  | 'document_classification'
  | 'supplier_field_extraction'
  | 'cross_document_comparison'
  | 'checklist_verification'
  | 'evidence_explanation'
  | 'supplier_document_qa';

export interface PromptModelConfig {
  model: string;
  temperature: number;
  maxTokens: number;
  responseFormat: 'json_object' | 'text';
}

export interface PromptDefinition<TInput = unknown, TOutput = unknown> {
  readonly promptId: string;
  readonly version: string;
  readonly operation: PromptOperation;
  readonly description: string;
  readonly systemPrompt: string;
  readonly taskInstructions: string;
  readonly inputSchema: z.ZodType<TInput>;
  readonly outputSchema: z.ZodType<TOutput>;
  readonly modelConfig: PromptModelConfig;
  readonly renderUserPrompt: (input: TInput) => string;
}

export interface RegisteredPrompt<TInput = unknown, TOutput = unknown> {
  readonly definition: PromptDefinition<TInput, TOutput>;
  readonly active: boolean;
  readonly registeredAt: string;
}

export interface PromptExecutionTrace {
  promptId: string;
  promptVersion: string;
  operation: PromptOperation;
  provider: string;
  model: string;
  modelConfig: PromptModelConfig;
  attempts: number;
  injectionSignalsDetected: string[];
  usage?: LlmUsage;
  executedAt: string;
}

export type PromptRegistryErrorCode =
  | 'VERSION_EXISTS'
  | 'NOT_FOUND'
  | 'NO_ACTIVE_PROMPT'
  | 'INVALID_INPUT';

export class PromptRegistryError extends Error {
  readonly code: PromptRegistryErrorCode;

  constructor(code: PromptRegistryErrorCode, message: string) {
    super(message);
    this.name = 'PromptRegistryError';
    this.code = code;
  }
}
