import {
  PromptRegistryError,
  type PromptDefinition,
  type PromptOperation,
  type RegisteredPrompt,
} from './types';

function versionKey(promptId: string, version: string): string {
  return `${promptId}@${version}`;
}

/**
 * Version-controlled, append-only prompt registry.
 * - Never silently overwrites an existing promptId@version.
 * - Preserves all historical versions when activating or deactivating.
 */
export class PromptRegistry {
  private readonly entries = new Map<string, RegisteredPrompt>();

  register<TInput, TOutput>(
    definition: PromptDefinition<TInput, TOutput>,
    options: { activate?: boolean } = {},
  ): RegisteredPrompt<TInput, TOutput> {
    const key = versionKey(definition.promptId, definition.version);
    if (this.entries.has(key)) {
      throw new PromptRegistryError(
        'VERSION_EXISTS',
        `Prompt version "${key}" already exists and cannot be overwritten. Create a new version instead.`,
      );
    }

    const shouldActivate = options.activate ?? false;
    if (shouldActivate) {
      this.deactivateOperation(definition.operation);
    }

    const entry: RegisteredPrompt<TInput, TOutput> = {
      definition: Object.freeze({
        ...definition,
        modelConfig: Object.freeze({ ...definition.modelConfig }),
      }),
      active: shouldActivate,
      registeredAt: new Date().toISOString(),
    };

    this.entries.set(key, entry as RegisteredPrompt);
    return entry;
  }

  activate(promptId: string, version: string): RegisteredPrompt {
    const key = versionKey(promptId, version);
    const existing = this.entries.get(key);
    if (!existing) {
      throw new PromptRegistryError('NOT_FOUND', `Prompt version "${key}" not found.`);
    }

    this.deactivateOperation(existing.definition.operation);
    const updated: RegisteredPrompt = { ...existing, active: true };
    this.entries.set(key, updated);
    return updated;
  }

  deactivate(promptId: string, version: string): RegisteredPrompt {
    const key = versionKey(promptId, version);
    const existing = this.entries.get(key);
    if (!existing) {
      throw new PromptRegistryError('NOT_FOUND', `Prompt version "${key}" not found.`);
    }

    const updated: RegisteredPrompt = { ...existing, active: false };
    this.entries.set(key, updated);
    return updated;
  }

  getActive<TInput = unknown, TOutput = unknown>(
    operation: PromptOperation,
  ): PromptDefinition<TInput, TOutput> {
    for (const entry of this.entries.values()) {
      if (entry.definition.operation === operation && entry.active) {
        return entry.definition as PromptDefinition<TInput, TOutput>;
      }
    }
    throw new PromptRegistryError(
      'NO_ACTIVE_PROMPT',
      `No active prompt version is configured for operation "${operation}".`,
    );
  }

  getVersion<TInput = unknown, TOutput = unknown>(
    promptId: string,
    version: string,
  ): RegisteredPrompt<TInput, TOutput> | null {
    const entry = this.entries.get(versionKey(promptId, version));
    return (entry as RegisteredPrompt<TInput, TOutput>) ?? null;
  }

  listVersions(promptId?: string): RegisteredPrompt[] {
    const all = Array.from(this.entries.values());
    if (!promptId) return all;
    return all.filter((entry) => entry.definition.promptId === promptId);
  }

  private deactivateOperation(operation: PromptOperation): void {
    for (const [key, entry] of this.entries.entries()) {
      if (entry.definition.operation === operation && entry.active) {
        this.entries.set(key, { ...entry, active: false });
      }
    }
  }
}
