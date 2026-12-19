import path from 'node:path';
import { createDefaultLlmService } from '../../llm/llmClient';
import { defaultDatasetRoot, defaultOutputRoot, defaultRagEvalRoot } from './loadDataset';
import { formatPerformanceSummary, writePerformanceReports } from './report';
import { runPerformanceEvaluation } from './runEvaluation';
import { sanitizePerformanceText } from './sanitize';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let datasetRoot = defaultDatasetRoot();
  let ragEvalRoot = defaultRagEvalRoot();
  let outputDir = defaultOutputRoot();
  let ocrEnabled = true;
  let verifyHashes = true;
  let enableLlm = false;
  let timeoutMs = 60_000;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === '--dataset' && next) {
      datasetRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--rag-dataset' && next) {
      ragEvalRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--out' && next) {
      outputDir = path.resolve(next);
      index += 1;
    } else if (arg === '--ocr' && next) {
      ocrEnabled = next !== 'false';
      index += 1;
    } else if (arg === '--timeout-ms' && next) {
      timeoutMs = Number(next);
      index += 1;
    } else if (arg === '--skip-hash-check') {
      verifyHashes = false;
    } else if (arg === '--llm') {
      enableLlm = true;
    } else if (arg === '--help') {
      process.stdout.write(
        'Usage: npm run eval:performance -- [--dataset <generated-dir>] [--out <dir>] [--ocr true|false] [--timeout-ms <n>] [--llm] [--skip-hash-check]\n',
      );
      return;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const llmService = enableLlm ? createDefaultLlmService() : null;
  if (enableLlm && !llmService) {
    throw new Error('LLM evaluation was requested, but no LLM provider is configured.');
  }

  const result = await runPerformanceEvaluation({
    datasetRoot,
    ragEvalRoot,
    ocrEnabled,
    verifyHashes,
    timeoutMs,
    llmService,
  });
  const written = await writePerformanceReports(result, outputDir);
  process.stdout.write(formatPerformanceSummary(result));
  process.stdout.write(`\nWrote evaluation artifacts to ${written.outputDir}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${sanitizePerformanceText(message)}\n`);
  process.exit(1);
});
