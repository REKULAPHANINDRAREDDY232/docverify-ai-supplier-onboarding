import fs from 'node:fs/promises';
import path from 'node:path';
import {
  PERSONAS,
  TASK_OUTCOMES,
  USABILITY_TASKS,
  type PersonaId,
  type RejectedSession,
  type SessionTaskRecord,
  type TaskOutcome,
  type UsabilitySessionRecord,
} from './types';

const TASK_IDS = new Set(USABILITY_TASKS.map((task) => task.id));

export function defaultUsabilitySessionsRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/usability/sessions');
}

export function defaultUsabilityOutputRoot(): string {
  return path.resolve(
    __dirname,
    '../../../../datasets/phase4-synthetic/evaluation-results/usability',
  );
}

export async function loadUsabilitySessions(sessionsRoot: string): Promise<{
  accepted: UsabilitySessionRecord[];
  rejected: RejectedSession[];
}> {
  let fileNames: string[];
  try {
    fileNames = (await fs.readdir(sessionsRoot)).filter((name) => name.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { accepted: [], rejected: [] };
    }
    throw error;
  }

  const accepted: UsabilitySessionRecord[] = [];
  const rejected: RejectedSession[] = [];

  for (const fileName of fileNames.sort()) {
    const raw = await fs.readFile(path.join(sessionsRoot, fileName), 'utf8');
    try {
      const parsed = JSON.parse(raw) as unknown;
      const session = parseSession(parsed);
      const rejection = rejectionReason(session);
      if (rejection) {
        rejected.push({ fileName, reason: rejection });
        continue;
      }
      accepted.push(session);
    } catch (error) {
      rejected.push({
        fileName,
        reason: error instanceof Error ? error.message : 'Session file could not be parsed.',
      });
    }
  }

  return { accepted, rejected };
}

function parseSession(value: unknown): UsabilitySessionRecord {
  if (!value || typeof value !== 'object') {
    throw new Error('Session record must be a JSON object.');
  }
  const record = value as Partial<UsabilitySessionRecord>;
  if (!record.sessionId || !record.participantId) {
    throw new Error('sessionId and participantId are required.');
  }
  if (!PERSONAS.includes(record.persona as PersonaId)) {
    throw new Error('persona must be leena, markus, or rina.');
  }
  if (!record.consent || typeof record.consent.given !== 'boolean') {
    throw new Error('consent.given is required.');
  }
  if (!Array.isArray(record.tasks)) {
    throw new Error('tasks must be an array.');
  }

  return {
    sessionId: String(record.sessionId),
    participantId: String(record.participantId),
    persona: record.persona as PersonaId,
    consent: {
      given: record.consent.given,
      recordedAt: String(record.consent.recordedAt ?? ''),
      facilitatorId: String(record.consent.facilitatorId ?? ''),
    },
    independentParticipant: Boolean(record.independentParticipant),
    developerSelfTest: Boolean(record.developerSelfTest),
    environment: {
      uiUrl: String(record.environment?.uiUrl ?? ''),
      llmProvider: String(record.environment?.llmProvider ?? ''),
      datasetVersion: String(record.environment?.datasetVersion ?? ''),
    },
    tasks: record.tasks.map(parseTask),
    questionnaire: record.questionnaire ?? {},
    qualitative: {
      difficulties: asStringArray(record.qualitative?.difficulties),
      confusingTerms: asStringArray(record.qualitative?.confusingTerms),
      confusingUiElements: asStringArray(record.qualitative?.confusingUiElements),
      suggestions: asStringArray(record.qualitative?.suggestions),
      comments: asStringArray(record.qualitative?.comments),
    },
  };
}

function parseTask(value: unknown): SessionTaskRecord {
  if (!value || typeof value !== 'object') {
    throw new Error('Each task record must be an object.');
  }
  const task = value as Partial<SessionTaskRecord>;
  if (!task.taskId || !TASK_IDS.has(task.taskId)) {
    throw new Error(`Unknown or missing taskId: ${String(task.taskId ?? '')}`);
  }
  if (!TASK_OUTCOMES.includes(task.outcome as TaskOutcome)) {
    throw new Error(`Invalid outcome for ${task.taskId}.`);
  }
  const time =
    task.timeOnTaskSeconds == null ? null : Number(task.timeOnTaskSeconds);
  if (time != null && (!Number.isFinite(time) || time < 0)) {
    throw new Error(`Invalid timeOnTaskSeconds for ${task.taskId}.`);
  }
  return {
    taskId: task.taskId,
    outcome: task.outcome as TaskOutcome,
    assisted: Boolean(task.assisted),
    timeOnTaskSeconds: time,
    difficulties: asStringArray(task.difficulties),
    observerNotes: task.observerNotes == null ? null : String(task.observerNotes),
  };
}

function rejectionReason(session: UsabilitySessionRecord): string | null {
  if (!session.consent.given) {
    return 'Consent was not recorded. Feedback from this session is excluded.';
  }
  if (!session.consent.recordedAt || !session.consent.facilitatorId) {
    return 'Consent timestamp and facilitatorId are required.';
  }
  if (session.developerSelfTest || !session.independentParticipant) {
    return 'Developer self-testing is not independent user testing and is excluded.';
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}
