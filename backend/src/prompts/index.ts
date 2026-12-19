import type { LlmService } from '../llm/llmClient';
import { ALL_DEFAULT_PROMPTS } from './definitions';
import { registerExperimentPrompts } from './configurations';
import { composeSystemPrompt, detectPromptInjectionSignals } from './guardrails';
import { PromptRegistry } from './registry';
import {
  PromptRegistryError,
  type PromptDefinition,
  type PromptExecutionTrace,
  type PromptOperation,
} from './types';

export * from './types';
export * from './guardrails';
export * from './registry';
export * from './definitions';
export * from './configurations';
export * from './definitions/experiment';

export function createDefaultPromptRegistry(): PromptRegistry {
  const registry = new PromptRegistry();
  for (const prompt of ALL_DEFAULT_PROMPTS) {
    registry.register(prompt as PromptDefinition<unknown, unknown>, { activate: true });
  }
  registerExperimentPrompts(registry);
  return registry;
}

export const defaultPromptRegistry = createDefaultPromptRegistry();

export interface ExecutePromptOptions {
  registry?: PromptRegistry;
  promptId?: string;
  version?: string;
}

export interface ExecutePromptResult<TOutput> {
  data: TOutput;
  trace: PromptExecutionTrace;
}

/**
 * Executes a versioned prompt through LlmService, validating both input and output
 * against the prompt's explicit Zod schemas and returning an immutable execution trace.
 */
export async function executeVersionedPrompt<TInput, TOutput>(
  llmService: LlmService,
  operation: PromptOperation,
  input: TInput,
  options: ExecutePromptOptions = {},
): Promise<ExecutePromptResult<TOutput>> {
  const registry = options.registry ?? defaultPromptRegistry;

  const definition =
    options.promptId && options.version
      ? registry.getVersion<TInput, TOutput>(options.promptId, options.version)?.definition
      : registry.getActive<TInput, TOutput>(operation);

  if (!definition) {
    throw new PromptRegistryError(
      'NOT_FOUND',
      `Prompt "${options.promptId}@${options.version}" not found.`,
    );
  }

  const parsedInput = definition.inputSchema.safeParse(input);
  if (!parsedInput.success) {
    const details = parsedInput.error.issues
      .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
      .join('; ');
    throw new PromptRegistryError(
      'INVALID_INPUT',
      `Input failed prompt schema validation (${definition.promptId}@${definition.version}): ${details}`,
    );
  }

  const systemContent = composeSystemPrompt(definition.systemPrompt, definition.taskInstructions);
  const userContent = definition.renderUserPrompt(parsedInput.data);
  const injectionSignalsDetected = detectPromptInjectionSignals(userContent);

  const completion = await llmService.completeJson(
    {
      messages: [
        { role: 'system', content: systemContent },
        { role: 'user', content: userContent },
      ],
      temperature: definition.modelConfig.temperature,
      maxTokens: definition.modelConfig.maxTokens,
      responseFormat: definition.modelConfig.responseFormat,
    },
    definition.outputSchema,
  );

  return {
    data: completion.data,
    trace: {
      promptId: definition.promptId,
      promptVersion: definition.version,
      operation: definition.operation,
      provider: completion.provider,
      model: completion.model,
      modelConfig: { ...definition.modelConfig },
      attempts: completion.attempts,
      injectionSignalsDetected,
      usage: completion.usage,
      executedAt: new Date().toISOString(),
    },
  };
}
