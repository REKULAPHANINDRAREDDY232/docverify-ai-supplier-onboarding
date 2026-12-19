import path from 'node:path';
import { createDefaultLlmService } from '../../llm/llmClient';
import { defaultOutputRoot, defaultRagEvalRoot } from './loadDataset';
import { formatRagSummary, writeRagReports } from './report';
import { runRagEvaluation } from './runEvaluation';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let ragEvalRoot = defaultRagEvalRoot();
  let outputDir = defaultOutputRoot();
  let ocrEnabled = true;
  let enableLlm = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === '--dataset' && next) {
      ragEvalRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--out' && next) {
      outputDir = path.resolve(next);
      index += 1;
    } else if (arg === '--ocr' && next) {
      ocrEnabled = next !== 'false';
      index += 1;
    } else if (arg === '--llm') {
      enableLlm = true;
    }
  }

  const result = await runRagEvaluation({
    ragEvalRoot,
    ocrEnabled,
    llmService: enableLlm ? createDefaultLlmService() : null,
  });
  const written = await writeRagReports(result, outputDir);
  process.stdout.write(formatRagSummary(result));
  process.stdout.write(`\nWrote evaluation artifacts to ${written.outputDir}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
