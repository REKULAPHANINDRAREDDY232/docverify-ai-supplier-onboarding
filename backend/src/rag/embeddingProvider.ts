import { env } from '../config/env';
import { sanitizeLlmErrorText } from '../llm/types';

export interface EmbeddingUsage {
  promptTokens?: number;
  totalTokens?: number;
  cost?: number;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
  consumeLastUsage?(): EmbeddingUsage | undefined;
}

/**
 * Deterministic hashed-token TF embedding provider.
 * Requires no external API keys, runs locally in milliseconds, and produces
 * L2-normalized vectors suitable for cosine similarity search in Qdrant or memory.
 */
export class LocalDeterministicEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'local_deterministic';
  readonly dimensions: number;

  constructor(dimensions = 256) {
    this.dimensions = dimensions;
  }

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedSingle(text));
  }

  private embedSingle(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    if (tokens.length === 0) {
      return vector;
    }

    for (const token of tokens) {
      let hash = 2166136261;
      for (let i = 0; i < token.length; i += 1) {
        hash ^= token.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      const bucket = Math.abs(hash) % this.dimensions;
      const sign = (hash & 1) === 0 ? 1 : -1;
      vector[bucket] += sign;
    }

    let norm = 0;
    for (const val of vector) {
      norm += val * val;
    }
    const denom = Math.sqrt(norm);
    if (denom > 0) {
      for (let i = 0; i < vector.length; i += 1) {
        vector[i] = vector[i] / denom;
      }
    }
    return vector;
  }
}

export interface OpenAiEmbeddingConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  dimensions: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Configurable OpenAI-compatible embeddings provider (`POST /embeddings`).
 */
export class OpenAiCompatibleEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'openai_compatible';
  readonly dimensions: number;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private lastUsage: EmbeddingUsage | undefined;

  constructor(config: OpenAiEmbeddingConfig) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.model = config.model;
    this.dimensions = config.dimensions;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  consumeLastUsage(): EmbeddingUsage | undefined {
    const usage = this.lastUsage;
    this.lastUsage = undefined;
    return usage;
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!this.apiKey) {
      throw new Error('EMBEDDING_API_KEY is not configured');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(`${this.baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          input: texts,
          dimensions: this.dimensions,
        }),
        signal: controller.signal,
      });

      const bodyText = await response.text();
      if (!response.ok) {
        throw new Error(
          sanitizeLlmErrorText(`Embedding provider error (${response.status}): ${bodyText}`, [
            this.apiKey,
          ]),
        );
      }

      const parsed = JSON.parse(bodyText) as {
        data?: Array<{ index: number; embedding: number[] }>;
        usage?: {
          prompt_tokens?: number;
          total_tokens?: number;
          cost?: number;
          total_cost?: number;
        };
        cost?: number;
      };
      if (!parsed.data || parsed.data.length !== texts.length) {
        throw new Error('Embedding provider returned unexpected vector count');
      }

      const costCandidates = [parsed.usage?.cost, parsed.usage?.total_cost, parsed.cost];
      const cost = costCandidates.find(
        (candidate) =>
          typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0,
      );
      this.lastUsage = {
        promptTokens: parsed.usage?.prompt_tokens,
        totalTokens: parsed.usage?.total_tokens,
        cost,
      };

      return parsed.data
        .slice()
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createDefaultEmbeddingProvider(): EmbeddingProvider {
  if (env.EMBEDDING_PROVIDER === 'openai_compatible' && env.EMBEDDING_API_KEY?.trim()) {
    return new OpenAiCompatibleEmbeddingProvider({
      apiKey: env.EMBEDDING_API_KEY.trim(),
      baseUrl: env.EMBEDDING_BASE_URL,
      model: env.EMBEDDING_MODEL,
      dimensions: env.EMBEDDING_DIMENSIONS,
    });
  }
  return new LocalDeterministicEmbeddingProvider(env.EMBEDDING_DIMENSIONS);
}
