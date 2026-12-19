import path from 'node:path';
import { defaultDatasetRoot, defaultOutputRoot } from './loadDataset';
import { formatUs04Summary, writeUs04Reports } from './report';
import { runUs04Evaluation } from './runEvaluation';

interface CliOptions {
  datasetRoot: string;
  outputDir: string;
  ocrEnabled: boolean;
  verifyHashes: boolean;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const result = await runUs04Evaluation({
    datasetRoot: options.datasetRoot,
    ocrEnabled: options.ocrEnabled,
    verifyHashes: options.verifyHashes,
    llmProviderLabel: 'disabled',
  });
  const written = await writeUs04Reports(result, options.outputDir);
  process.stdout.write(formatUs04Summary(result));
  process.stdout.write(`\nWrote evaluation artifacts to ${written.outputDir}\n`);
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    datasetRoot: defaultDatasetRoot(),
    outputDir: defaultOutputRoot(),
    ocrEnabled: true,
    verifyHashes: true,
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
    } else if (arg === '--help') {
      process.stdout.write(
        [
          'Usage: npm run eval:us04 -- [--dataset <generated-dir>] [--out <dir>] [--ocr true|false] [--skip-hash-check]',
          '',
        ].join('\n'),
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
