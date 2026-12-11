import type { z } from 'zod';
import { env } from '../config/env';
import { OpenAiCompatibleLlmProvider } from './openaiCompatibleProvider';
import {
  LlmError,
  type LlmCompletionRequest,
  type LlmProvider,
  type LlmUsage,
} from './types';

export interface LlmServiceOptions {
  maxRetries?: number;
  retryBaseDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
}

export interface StructuredJsonResult<T> {
  data: T;
  model: string;
  provider: string;
  attempts: number;
  usage?: LlmUsage;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Strips optional ```json ... ``` markdown fences returned by some models.
 */
function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

/**
 * Reusable LLM service providing bounded retries, backoff, JSON parsing,
 * and strict Zod schema validation across any LlmProvider.
 */
export class LlmService {
  private readonly provider: LlmProvider;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(provider: LlmProvider, options: LlmServiceOptions = {}) {
    this.provider = provider;
    this.maxRetries = options.maxRetries ?? env.LLM_MAX_RETRIES;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 300;
    this.sleepFn = options.sleepFn ?? defaultSleep;
  }

  get providerName(): string {
    return this.provider.name;
  }

  async completeJson<T>(
    request: LlmCompletionRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredJsonResult<T>> {
    const totalAttempts = this.maxRetries + 1;
    let lastError: LlmError | null = null;

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      try {
        const response = await this.provider.complete({
          ...request,
          responseFormat: 'json_object',
        });

        const cleaned = stripCodeFences(response.content);
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(cleaned);
        } catch {
          throw new LlmError('INVALID_JSON', 'LLM returned invalid JSON output', {
            retryable: true,
          });
        }

        const validated = schema.safeParse(parsedJson);
        if (!validated.success) {
          const issues = validated.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ');
          throw new LlmError(
            'SCHEMA_VALIDATION',
            `LLM JSON failed schema validation: ${issues}`,
            { retryable: true },
          );
        }

        return {
          data: validated.data,
          model: response.model,
          provider: response.provider,
          attempts: attempt,
          usage: response.usage,
        };
      } catch (error) {
        const llmError =
          error instanceof LlmError
            ? error
            : new LlmError(
                'PROVIDER_ERROR',
                error instanceof Error ? error.message : 'Unexpected LLM error',
                { retryable: true },
              );

        lastError = llmError;

        if (!llmError.retryable || attempt >= totalAttempts) {
          throw llmError;
        }

        const backoffMs =
          llmError.retryAfterMs ?? this.retryBaseDelayMs * Math.pow(2, attempt - 1);
        await this.sleepFn(backoffMs);
      }
    }

    throw lastError ?? new LlmError('PROVIDER_ERROR', 'LLM request failed after retries');
  }
}

/**
 * Creates the default configured LlmService from environment variables.
 * Returns null when LLM_PROVIDER is 'disabled' or LLM_API_KEY is not set.
 */
export function createDefaultLlmService(): LlmService | null {
  if (env.LLM_PROVIDER === 'disabled' || !env.LLM_API_KEY?.trim()) {
    return null;
  }

  const provider = new OpenAiCompatibleLlmProvider({
    apiKey: env.LLM_API_KEY.trim(),
    baseUrl: env.LLM_BASE_URL,
    model: env.LLM_MODEL,
    defaultTimeoutMs: env.LLM_TIMEOUT_MS,
  });

  return new LlmService(provider, {
    maxRetries: env.LLM_MAX_RETRIES,
  });
}
