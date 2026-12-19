import path from 'node:path';
import { createDefaultLlmService } from '../../llm/llmClient';
import { defaultDatasetRoot } from '../us04/loadDataset';
import { defaultRagEvalRoot } from '../rag/loadDataset';
import {
  defaultPromptOptimizationOutputRoot,
  formatPromptOptimizationSummary,
  writePromptOptimizationReports,
} from './report';
import { runPromptOptimizationExperiment } from './runExperiment';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let datasetRoot = defaultDatasetRoot();
  let ragEvalRoot = defaultRagEvalRoot();
  let outputDir = defaultPromptOptimizationOutputRoot();
  let ocrEnabled = true;
  let llmMode: 'auto' | 'on' | 'off' = 'auto';

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === '--dataset' && next) {
      datasetRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--rag-eval' && next) {
      ragEvalRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--out' && next) {
      outputDir = path.resolve(next);
      index += 1;
    } else if (arg === '--ocr' && next) {
      ocrEnabled = next !== 'false';
      index += 1;
    } else if (arg === '--llm') {
      llmMode = 'on';
    } else if (arg === '--no-llm') {
      llmMode = 'off';
    }
  }

  const configuredLlm = createDefaultLlmService();
  const llmService = llmMode === 'off' ? null : configuredLlm;
  if (llmMode === 'on' && !llmService) {
    throw new Error(
      'LLM evaluation was requested, but no provider key is configured. Re-run without --llm or set LLM_PROVIDER and LLM_API_KEY.',
    );
  }

  const result = await runPromptOptimizationExperiment({
    datasetRoot,
    ragEvalRoot,
    ocrEnabled,
    llmService,
  });
  const written = await writePromptOptimizationReports(result, outputDir);
  process.stdout.write(formatPromptOptimizationSummary(result));
  process.stdout.write(`\nWrote evaluation artifacts to ${written.outputDir}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
