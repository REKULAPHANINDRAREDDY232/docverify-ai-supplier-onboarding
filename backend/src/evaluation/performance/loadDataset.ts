import path from 'node:path';
import { loadUs05Dataset } from '../us05/loadDataset';
import { loadGuidanceSources, loadRagQuestionDataset } from '../rag/loadDataset';

export function defaultDatasetRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/generated');
}

export function defaultRagEvalRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/rag-eval');
}

export function defaultOutputRoot(): string {
  return path.resolve(
    __dirname,
    '../../../../datasets/phase4-synthetic/evaluation-results/performance',
  );
}

export async function loadPerformanceDataset(options: {
  datasetRoot: string;
  ragEvalRoot: string;
  verifyHashes?: boolean;
}) {
  const dataset = await loadUs05Dataset(options.datasetRoot, {
    verifyHashes: options.verifyHashes,
  });
  const questions = await loadRagQuestionDataset(options.ragEvalRoot);
  const guidance = await loadGuidanceSources(options.ragEvalRoot);
  return { dataset, questions, guidance };
}
