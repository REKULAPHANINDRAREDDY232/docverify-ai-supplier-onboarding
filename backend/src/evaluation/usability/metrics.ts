import type {
  PersonaId,
  TaskMetric,
  UsabilityEvaluationResult,
  UsabilitySessionRecord,
} from './types';
import { PERSONAS, USABILITY_PROTOCOL_VERSION, USABILITY_TASKS } from './types';
import type { RejectedSession } from './types';

export function evaluateUsabilitySessions(
  sessions: UsabilitySessionRecord[],
  rejected: RejectedSession[],
): UsabilityEvaluationResult {
  const byTask = USABILITY_TASKS.map((task) => summarizeTask(task.id, task.title, sessions));
  const completed = sessions.flatMap((session) =>
    session.tasks.filter((task) => task.outcome === 'complete' && !task.assisted),
  );
  const attempts = sessions.flatMap((session) => session.tasks);
  const timed = attempts
    .map((task) => task.timeOnTaskSeconds)
    .filter((value): value is number => value != null);

  const conducted = sessions.length > 0;
  const findings = conducted
    ? [
        `${sessions.length} independent consented session(s) were included.`,
        `Unassisted completion rate: ${formatRate(rate(completed.length, attempts.length))}.`,
        timed.length > 0
          ? `Time-on-task was recorded for ${timed.length} task attempt(s).`
          : 'Time-on-task was not recorded for the included sessions.',
      ]
    : [
        'The usability test was not conducted. No independent consented participant sessions were available.',
        'Proposed scenarios, the questionnaire, and completion criteria are protocol materials only.',
        'No interviews, task scores, times, or participant quotes are reported.',
        'Developer walkthroughs are not treated as user-testing findings.',
      ];

  return {
    metadata: {
      generatedAt: new Date().toISOString(),
      protocolVersion: USABILITY_PROTOCOL_VERSION,
      testStatus: conducted ? 'conducted' : 'not_conducted',
      independentSessions: sessions.length,
      rejectedSessions: rejected.length,
      disclaimer:
        'This report uses only consented independent session records. It does not fabricate interviews or feedback. Developer self-testing is excluded from results.',
    },
    completion: {
      overallRate: conducted ? rate(completed.length, attempts.length) : null,
      byPersona: Object.fromEntries(
        PERSONAS.map((persona) => [persona, personaRate(persona, sessions)]),
      ) as Record<PersonaId, number | null>,
      byTask,
    },
    timeOnTask: {
      overallMeanSeconds: timed.length > 0 ? mean(timed) : null,
      samples: timed.length,
    },
    collectedFeedback: conducted
      ? collectFeedback(sessions)
      : {
          difficulties: [],
          confusingTerms: [],
          confusingUiElements: [],
          suggestions: [],
          comments: [],
        },
    rejectedSessions: rejected,
    findings,
  };
}

function summarizeTask(
  taskId: string,
  title: string,
  sessions: UsabilitySessionRecord[],
): TaskMetric {
  const attempts = sessions.flatMap((session) =>
    session.tasks.filter((task) => task.taskId === taskId),
  );
  const completedUnassisted = attempts.filter(
    (task) => task.outcome === 'complete' && !task.assisted,
  ).length;
  const times = attempts
    .map((task) => task.timeOnTaskSeconds)
    .filter((value): value is number => value != null);

  return {
    taskId,
    title,
    attempts: attempts.length,
    completedUnassisted,
    completionRate: attempts.length > 0 ? completedUnassisted / attempts.length : null,
    assistedCount: attempts.filter((task) => task.assisted).length,
    timeOnTaskSeconds: {
      samples: times.length,
      mean: times.length > 0 ? mean(times) : null,
      median: times.length > 0 ? median(times) : null,
    },
  };
}

function personaRate(persona: PersonaId, sessions: UsabilitySessionRecord[]): number | null {
  const personaSessions = sessions.filter((session) => session.persona === persona);
  const attempts = personaSessions.flatMap((session) => session.tasks);
  if (attempts.length === 0) return null;
  const completed = attempts.filter((task) => task.outcome === 'complete' && !task.assisted);
  return completed.length / attempts.length;
}

function collectFeedback(sessions: UsabilitySessionRecord[]) {
  return {
    difficulties: unique(sessions.flatMap((session) => session.qualitative.difficulties)),
    confusingTerms: unique(sessions.flatMap((session) => session.qualitative.confusingTerms)),
    confusingUiElements: unique(
      sessions.flatMap((session) => session.qualitative.confusingUiElements),
    ),
    suggestions: unique(sessions.flatMap((session) => session.qualitative.suggestions)),
    comments: unique(sessions.flatMap((session) => session.qualitative.comments)),
  };
}

function rate(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return numerator / denominator;
}

function mean(values: number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[middle];
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function formatRate(value: number | null): string {
  return value == null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
}
