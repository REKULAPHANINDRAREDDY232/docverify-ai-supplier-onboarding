import type { LlmService, StructuredJsonResult } from '../../llm/llmClient';
import type { LlmCompletionRequest, LlmUsage } from '../../llm/types';
import type { EmbeddingProvider, EmbeddingUsage } from '../../rag/embeddingProvider';
import type { z } from 'zod';
import { elapsedMs } from './timing';

export interface CollectedUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  embeddingTokens: number | null;
  providerCost: number | null;
  externalDurationMs: number;
}

export class UsageCollector {
  private readonly events: CollectedUsage[] = [];

  recordLlm(usage: LlmUsage | undefined, durationMs: number): void {
    this.events.push({
      inputTokens: usage?.promptTokens ?? null,
      outputTokens: usage?.completionTokens ?? null,
      embeddingTokens: null,
      providerCost: usage?.cost ?? null,
      externalDurationMs: durationMs,
    });
  }

  recordEmbedding(usage: EmbeddingUsage | undefined, durationMs: number, external: boolean): void {
    this.events.push({
      inputTokens: null,
      outputTokens: null,
      embeddingTokens: usage?.totalTokens ?? usage?.promptTokens ?? null,
      providerCost: usage?.cost ?? null,
      externalDurationMs: external ? durationMs : 0,
    });
  }

  snapshot(): CollectedUsage {
    return this.events.reduce<CollectedUsage>(
      (total, event) => ({
        inputTokens: addNullable(total.inputTokens, event.inputTokens),
        outputTokens: addNullable(total.outputTokens, event.outputTokens),
        embeddingTokens: addNullable(total.embeddingTokens, event.embeddingTokens),
        providerCost: addNullable(total.providerCost, event.providerCost),
        externalDurationMs: total.externalDurationMs + event.externalDurationMs,
      }),
      {
        inputTokens: null,
        outputTokens: null,
        embeddingTokens: null,
        providerCost: null,
        externalDurationMs: 0,
      },
    );
  }

  reset(): void {
    this.events.length = 0;
  }
}

export class InstrumentedEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  readonly locale: 'local' | 'external';

  constructor(
    private readonly inner: EmbeddingProvider,
    private readonly collector: UsageCollector,
  ) {
    this.name = inner.name;
    this.dimensions = inner.dimensions;
    this.locale = inner.name === 'local_deterministic' ? 'local' : 'external';
  }

  async embed(texts: string[]): Promise<number[][]> {
    const startedAt = performance.now();
    const vectors = await this.inner.embed(texts);
    const durationMs = elapsedMs(startedAt);
    this.collector.recordEmbedding(
      this.inner.consumeLastUsage?.(),
      durationMs,
      this.locale === 'external',
    );
    return vectors;
  }
}

export function instrumentLlmService(
  llmService: LlmService,
  collector: UsageCollector,
): LlmService {
  const original = llmService.completeJson.bind(llmService);
  llmService.completeJson = async <T>(
    request: LlmCompletionRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredJsonResult<T>> => {
    const startedAt = performance.now();
    const result = await original(request, schema);
    collector.recordLlm(result.usage, elapsedMs(startedAt));
    return result;
  };
  return llmService;
}

function addNullable(left: number | null, right: number | null): number | null {
  if (left == null && right == null) {
    return null;
  }
  return (left ?? 0) + (right ?? 0);
}
