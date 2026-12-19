import {
  LlmError,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmProvider,
} from './types';

export interface OpenAiCompatibleConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  defaultTimeoutMs: number;
  fetchFn?: typeof fetch;
}

interface ChatCompletionApiResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
    total_cost?: number;
  };
  cost?: number;
  error?: {
    message?: string;
  };
}

function providerReportedCost(parsed: ChatCompletionApiResponse | null): number | undefined {
  const candidates = [parsed?.usage?.cost, parsed?.usage?.total_cost, parsed?.cost];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
      return candidate;
    }
  }
  return undefined;
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 30_000);
  }
  return undefined;
}

/**
 * Reusable OpenAI-compatible Chat Completions provider using Node's native fetch.
 * Works with OpenAI, Azure OpenAI, OpenRouter, Groq, vLLM, and Ollama (/v1).
 */
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  readonly name = 'openai_compatible';
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: OpenAiCompatibleConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.model = config.model;
    this.defaultTimeoutMs = config.defaultTimeoutMs;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    if (!this.apiKey) {
      throw new LlmError('NOT_CONFIGURED', 'LLM API key is not configured', { retryable: false });
    }

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const body: Record<string, unknown> = {
      model: this.model,
      messages: request.messages,
      temperature: request.temperature ?? 0,
    };

    if (request.maxTokens !== undefined) {
      body.max_tokens = request.maxTokens;
    }
    if (request.responseFormat === 'json_object') {
      body.response_format = { type: 'json_object' };
    }

    try {
      const response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsed: ChatCompletionApiResponse | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as ChatCompletionApiResponse) : null;
      } catch {
        parsed = null;
      }

      if (!response.ok) {
        const providerMsg = parsed?.error?.message ?? `HTTP ${response.status}`;
        const secrets = [this.apiKey];

        if (response.status === 401 || response.status === 403) {
          throw new LlmError(
            'AUTH_ERROR',
            `LLM provider authentication failed (${response.status})`,
            {
              retryable: false,
              statusCode: response.status,
              secretsToRedact: secrets,
            },
          );
        }

        if (response.status === 429) {
          throw new LlmError('RATE_LIMIT', `LLM provider rate limit exceeded: ${providerMsg}`, {
            retryable: true,
            statusCode: 429,
            retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
            secretsToRedact: secrets,
          });
        }

        const retryable = response.status >= 500 || response.status === 408;
        throw new LlmError(
          'PROVIDER_ERROR',
          `LLM provider error (${response.status}): ${providerMsg}`,
          {
            retryable,
            statusCode: response.status,
            secretsToRedact: secrets,
          },
        );
      }

      const content = parsed?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new LlmError('INVALID_JSON', 'LLM provider returned an empty completion', {
          retryable: true,
          secretsToRedact: [this.apiKey],
        });
      }

      return {
        content,
        model: parsed?.model ?? this.model,
        provider: this.name,
        usage: parsed?.usage
          ? {
              promptTokens: parsed.usage.prompt_tokens,
              completionTokens: parsed.usage.completion_tokens,
              totalTokens: parsed.usage.total_tokens,
              cost: providerReportedCost(parsed),
            }
          : providerReportedCost(parsed) != null
            ? { cost: providerReportedCost(parsed) }
            : undefined,
      };
    } catch (error) {
      if (error instanceof LlmError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new LlmError('TIMEOUT', `LLM request timed out after ${timeoutMs}ms`, {
          retryable: true,
          secretsToRedact: [this.apiKey],
        });
      }
      const message = error instanceof Error ? error.message : 'Unknown network error';
      throw new LlmError('PROVIDER_ERROR', `LLM request failed: ${message}`, {
        retryable: true,
        secretsToRedact: [this.apiKey],
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
