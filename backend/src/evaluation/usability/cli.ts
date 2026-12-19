import path from 'node:path';
import {
  defaultUsabilityOutputRoot,
  defaultUsabilitySessionsRoot,
  loadUsabilitySessions,
} from './loadSessions';
import { evaluateUsabilitySessions } from './metrics';
import { formatUsabilitySummary, writeUsabilityReports } from './report';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let sessionsRoot = defaultUsabilitySessionsRoot();
  let outputDir = defaultUsabilityOutputRoot();

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === '--sessions' && next) {
      sessionsRoot = path.resolve(next);
      index += 1;
    } else if (arg === '--out' && next) {
      outputDir = path.resolve(next);
      index += 1;
    }
  }

  const loaded = await loadUsabilitySessions(sessionsRoot);
  const result = evaluateUsabilitySessions(loaded.accepted, loaded.rejected);
  const written = await writeUsabilityReports(result, outputDir);
  process.stdout.write(formatUsabilitySummary(result));
  process.stdout.write(`\nWrote evaluation artifacts to ${written.outputDir}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
