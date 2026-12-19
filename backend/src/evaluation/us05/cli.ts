import path from 'node:path';
import { createDefaultLlmService } from '../../llm/llmClient';
import { defaultDatasetRoot, defaultOutputRoot } from './loadDataset';
import { formatUs05Summary, writeUs05Reports } from './report';
import { runUs05Evaluation } from './runEvaluation';

interface CliOptions {
  datasetRoot: string;
  outputDir: string;
  ocrEnabled: boolean;
  verifyHashes: boolean;
  enableLlm: boolean;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const llmService = options.enableLlm ? createDefaultLlmService() : null;
  const result = await runUs05Evaluation({
    datasetRoot: options.datasetRoot,
    ocrEnabled: options.ocrEnabled,
    verifyHashes: options.verifyHashes,
    llmService,
    llmProviderLabel: llmService ? 'openai_compatible' : 'disabled',
  });
  const written = await writeUs05Reports(result, options.outputDir);
  process.stdout.write(formatUs05Summary(result));
  process.stdout.write(`\nWrote evaluation artifacts to ${written.outputDir}\n`);
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    datasetRoot: defaultDatasetRoot(),
    outputDir: defaultOutputRoot(),
    ocrEnabled: true,
    verifyHashes: true,
    enableLlm: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === '--dataset' && next) {
      options.datasetRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--out' && next) {
      options.outputDir = path.resolve(next);
      index += 1;
    } else if (arg === '--ocr' && next) {
      options.ocrEnabled = next !== 'false';
      index += 1;
    } else if (arg === '--skip-hash-check') {
      options.verifyHashes = false;
    } else if (arg === '--llm') {
      options.enableLlm = true;
    } else if (arg === '--help') {
      process.stdout.write(
        'Usage: npm run eval:us05 -- [--dataset <generated-dir>] [--out <dir>] [--ocr true|false] [--llm] [--skip-hash-check]\n',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
