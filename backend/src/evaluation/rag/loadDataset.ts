import fs from 'node:fs/promises';
import path from 'node:path';
import type { GuidanceSourceFixture, RagQuestionDataset } from './types';

export function defaultGeneratedRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/generated');
}

export function defaultRagEvalRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/rag-eval');
}

export function defaultOutputRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/evaluation-results/rag');
}

export async function loadRagQuestionDataset(ragEvalRoot: string): Promise<RagQuestionDataset> {
  return readJson<RagQuestionDataset>(path.join(ragEvalRoot, 'questions.json'));
}

export async function loadGuidanceSources(ragEvalRoot: string): Promise<{
  workspaceId: string;
  sources: GuidanceSourceFixture[];
}> {
  return readJson(path.join(ragEvalRoot, 'guidance-sources.json'));
}

async function readJson<T>(filePath: string): Promise<T> {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw) as T;
}
