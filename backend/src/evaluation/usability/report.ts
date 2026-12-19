import fs from 'node:fs/promises';
import path from 'node:path';
import type { UsabilityEvaluationResult } from './types';

export async function writeUsabilityReports(
  result: UsabilityEvaluationResult,
  outputDir: string,
): Promise<{ outputDir: string }> {
  await fs.mkdir(outputDir, { recursive: true });
  const summary = formatUsabilitySummary(result);
  await fs.writeFile(path.join(outputDir, 'metrics.json'), `${JSON.stringify(result, null, 2)}\n`);
  await fs.writeFile(path.join(outputDir, 'summary.md'), summary);
  const findingsPath = path.resolve(__dirname, '../../../../docs/usability/findings-report.md');
  await fs.mkdir(path.dirname(findingsPath), { recursive: true });
  await fs.writeFile(findingsPath, summary);
  return { outputDir };
}

export function formatUsabilitySummary(result: UsabilityEvaluationResult): string {
  const lines = [
    '# Usability findings report',
    '',
    result.metadata.disclaimer,
    '',
    `- Generated at: ${result.metadata.generatedAt}`,
    `- Protocol version: ${result.metadata.protocolVersion}`,
    `- Test status: ${result.metadata.testStatus === 'not_conducted' ? 'not conducted' : 'conducted'}`,
    `- Independent consented sessions: ${result.metadata.independentSessions}`,
    `- Rejected session files: ${result.metadata.rejectedSessions}`,
    '',
    '## Result status',
    '',
    ...result.findings.map((finding) => `- ${finding}`),
    '',
    '## Measured results',
    '',
  ];

  if (result.metadata.testStatus === 'not_conducted') {
    lines.push(
      'No task completion rates, times-on-task, questionnaires, or qualitative findings are reported because the test was not conducted with real participants.',
    );
    lines.push('');
    lines.push('## Proposed evaluation, not findings');
    lines.push('');
    lines.push(
      'The scenarios, questionnaire, consent form, and completion criteria in `docs/usability/` are ready for use with real participants. They are not evidence of usability outcomes.',
    );
    lines.push('');
  } else {
    lines.push('| Measure | Value |');
    lines.push('| --- | --- |');
    lines.push(`| Overall unassisted completion rate | ${formatRate(result.completion.overallRate)} |`);
    lines.push(`| Leena completion rate | ${formatRate(result.completion.byPersona.leena)} |`);
    lines.push(`| Markus completion rate | ${formatRate(result.completion.byPersona.markus)} |`);
    lines.push(`| Rina completion rate | ${formatRate(result.completion.byPersona.rina)} |`);
    lines.push(
      `| Mean time-on-task | ${
        result.timeOnTask.overallMeanSeconds == null
          ? 'n/a'
          : `${result.timeOnTask.overallMeanSeconds.toFixed(1)} s`
      } |`,
    );
    lines.push('');
    lines.push('| Task | Attempts | Unassisted completions | Completion rate | Mean time |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const task of result.completion.byTask) {
      lines.push(
        `| ${task.taskId} ${task.title} | ${task.attempts} | ${task.completedUnassisted} | ${formatRate(task.completionRate)} | ${
          task.timeOnTaskSeconds.mean == null ? 'n/a' : `${task.timeOnTaskSeconds.mean.toFixed(1)} s`
        } |`,
      );
    }
    lines.push('');
    lines.push('## Participant-reported difficulties');
    lines.push('');
    lines.push(...listOrNone(result.collectedFeedback.difficulties));
    lines.push('');
    lines.push('## Confusing terminology');
    lines.push('');
    lines.push(...listOrNone(result.collectedFeedback.confusingTerms));
    lines.push('');
    lines.push('## Confusing UI elements');
    lines.push('');
    lines.push(...listOrNone(result.collectedFeedback.confusingUiElements));
    lines.push('');
    lines.push('## Suggestions for improvement');
    lines.push('');
    lines.push(...listOrNone(result.collectedFeedback.suggestions));
    lines.push('');
    lines.push('## Qualitative comments');
    lines.push('');
    lines.push(...listOrNone(result.collectedFeedback.comments));
    lines.push('');
  }

  if (result.rejectedSessions.length > 0) {
    lines.push('## Rejected session files');
    lines.push('');
    for (const rejected of result.rejectedSessions) {
      lines.push(`- ${rejected.fileName}: ${rejected.reason}`);
    }
    lines.push('');
  }

  lines.push('## Re-run');
  lines.push('');
  lines.push(
    'Place consented independent session JSON files in `datasets/phase4-synthetic/usability/sessions/`, then run `npm run eval:usability` from `backend/`.',
  );
  lines.push('');
  return lines.join('\n');
}

function formatRate(value: number | null): string {
  return value == null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
}

function listOrNone(values: string[]): string[] {
  return values.length > 0 ? values.map((value) => `- ${value}`) : ['- None recorded.'];
}
