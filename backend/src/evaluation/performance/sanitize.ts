import { sanitizeLlmErrorText } from '../../llm/types';

export function collectSecretValues(env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.LLM_API_KEY, env.EMBEDDING_API_KEY, env.JWT_SECRET, env.TEST_JWT_SECRET]
    .filter((value): value is string => Boolean(value && value.trim().length >= 6))
    .map((value) => value.trim());
}

export function sanitizePerformanceText(
  input: string,
  secrets: string[] = collectSecretValues(),
): string {
  return sanitizeLlmErrorText(input, secrets);
}

export function containsCredentialLeak(
  input: string,
  secrets: string[] = collectSecretValues(),
): boolean {
  return secrets.some((secret) => secret.length >= 6 && input.includes(secret));
}
