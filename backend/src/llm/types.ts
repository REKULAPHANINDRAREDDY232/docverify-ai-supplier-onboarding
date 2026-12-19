export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'json_object' | 'text';
  timeoutMs?: number;
}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /** Present only when the provider response includes an explicit cost field. */
  cost?: number;
}

export interface LlmCompletionResponse {
  content: string;
  model: string;
  provider: string;
  usage?: LlmUsage;
}

export interface LlmProvider {
  readonly name: string;
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>;
}

export type LlmErrorCode =
  | 'NOT_CONFIGURED'
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'PROVIDER_ERROR'
  | 'INVALID_JSON'
  | 'SCHEMA_VALIDATION';

/**
 * Redacts potential API keys or Bearer tokens so credentials are never leaked
 * in error messages, HTTP responses, or logs.
 */
export function sanitizeLlmErrorText(input: string, secretsToRedact: string[] = []): string {
  let sanitized = input
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]');

  for (const secret of secretsToRedact) {
    if (secret && secret.length >= 6) {
      sanitized = sanitized.split(secret).join('[REDACTED_KEY]');
    }
  }
  return sanitized;
}

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly retryAfterMs?: number;

  constructor(
    code: LlmErrorCode,
    message: string,
    options: {
      retryable?: boolean;
      statusCode?: number;
      retryAfterMs?: number;
      secretsToRedact?: string[];
    } = {},
  ) {
    super(sanitizeLlmErrorText(message, options.secretsToRedact));
    this.name = 'LlmError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
  }
}
