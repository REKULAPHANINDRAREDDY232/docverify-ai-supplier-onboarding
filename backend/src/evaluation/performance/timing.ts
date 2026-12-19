import { LlmError } from '../../llm/types';
import { sanitizePerformanceText } from './sanitize';
import type { OperationStatus } from './types';

export class EvaluationTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(label: string, timeoutMs: number) {
    super(`${label} timed out after ${timeoutMs}ms`);
    this.name = 'EvaluationTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export function elapsedMs(startedAt: number): number {
  return Math.max(0, performance.now() - startedAt);
}

export async function withTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new EvaluationTimeoutError(label, timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export function classifyFailure(error: unknown): {
  status: Extract<OperationStatus, 'failed' | 'timeout'>;
  message: string;
} {
  if (error instanceof EvaluationTimeoutError) {
    return { status: 'timeout', message: sanitizePerformanceText(error.message) };
  }
  if (error instanceof LlmError && error.code === 'TIMEOUT') {
    return { status: 'timeout', message: sanitizePerformanceText(error.message) };
  }
  if (error instanceof Error && (error.name === 'AbortError' || /timed out/i.test(error.message))) {
    return { status: 'timeout', message: sanitizePerformanceText(error.message) };
  }
  const message = error instanceof Error ? error.message : 'Unknown evaluation error';
  return { status: 'failed', message: sanitizePerformanceText(message) };
}
