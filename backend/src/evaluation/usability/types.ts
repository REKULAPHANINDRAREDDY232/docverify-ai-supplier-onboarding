export const USABILITY_PROTOCOL_VERSION = '1.0.0';

export const PERSONAS = ['leena', 'markus', 'rina'] as const;
export type PersonaId = (typeof PERSONAS)[number];

export const TASK_OUTCOMES = ['complete', 'partial', 'fail', 'abandoned'] as const;
export type TaskOutcome = (typeof TASK_OUTCOMES)[number];

export interface UsabilityTaskDefinition {
  id: string;
  persona: PersonaId;
  title: string;
  goal: string;
}

export const USABILITY_TASKS: UsabilityTaskDefinition[] = [
  {
    id: 'L1',
    persona: 'leena',
    title: 'Identify received and missing documents',
    goal: 'Understand which documents have been received.',
  },
  {
    id: 'L2',
    persona: 'leena',
    title: 'Decide whether an update is needed',
    goal: 'Understand whether an update is needed.',
  },
  {
    id: 'L3',
    persona: 'leena',
    title: 'Interpret a document request and status',
    goal: 'Interpret document-related requests and status information.',
  },
  {
    id: 'M1',
    persona: 'markus',
    title: 'Read extracted supplier details',
    goal: 'Understand extracted supplier details.',
  },
  {
    id: 'M2',
    persona: 'markus',
    title: 'Identify a mismatch',
    goal: 'Identify mismatches.',
  },
  {
    id: 'M3',
    persona: 'markus',
    title: 'Identify an expired document',
    goal: 'Identify expired documents.',
  },
  {
    id: 'M4',
    persona: 'markus',
    title: 'Inspect source evidence',
    goal: 'Inspect source evidence.',
  },
  {
    id: 'M5',
    persona: 'markus',
    title: 'Interpret the advisory explanation',
    goal: 'Understand AI explanations.',
  },
  {
    id: 'M6',
    persona: 'markus',
    title: 'Ask a supplier-specific question',
    goal: 'Ask supplier-specific questions using RAG.',
  },
  {
    id: 'M7',
    persona: 'markus',
    title: 'Retain control of the final decision',
    goal: 'Retain control of final decisions.',
  },
  {
    id: 'R1',
    persona: 'rina',
    title: 'Maintain a checklist source',
    goal: 'Maintain checklist sources.',
  },
  {
    id: 'R2',
    persona: 'rina',
    title: 'Identify source versions',
    goal: 'Identify source versions.',
  },
  {
    id: 'R3',
    persona: 'rina',
    title: 'Review AI history and traceability',
    goal: 'Understand AI review history and traceability.',
  },
];

export interface SessionTaskRecord {
  taskId: string;
  outcome: TaskOutcome;
  assisted: boolean;
  timeOnTaskSeconds: number | null;
  difficulties: string[];
  observerNotes: string | null;
}

export interface UsabilitySessionRecord {
  sessionId: string;
  participantId: string;
  persona: PersonaId;
  consent: {
    given: boolean;
    recordedAt: string;
    facilitatorId: string;
  };
  independentParticipant: boolean;
  developerSelfTest: boolean;
  environment: {
    uiUrl: string;
    llmProvider: string;
    datasetVersion: string;
  };
  tasks: SessionTaskRecord[];
  questionnaire: Record<string, string | number | null>;
  qualitative: {
    difficulties: string[];
    confusingTerms: string[];
    confusingUiElements: string[];
    suggestions: string[];
    comments: string[];
  };
}

export interface RejectedSession {
  fileName: string;
  reason: string;
}

export interface TaskMetric {
  taskId: string;
  title: string;
  attempts: number;
  completedUnassisted: number;
  completionRate: number | null;
  assistedCount: number;
  timeOnTaskSeconds: {
    samples: number;
    mean: number | null;
    median: number | null;
  };
}

export interface UsabilityEvaluationResult {
  metadata: {
    generatedAt: string;
    protocolVersion: string;
    testStatus: 'not_conducted' | 'conducted';
    independentSessions: number;
    rejectedSessions: number;
    disclaimer: string;
  };
  completion: {
    overallRate: number | null;
    byPersona: Record<PersonaId, number | null>;
    byTask: TaskMetric[];
  };
  timeOnTask: {
    overallMeanSeconds: number | null;
    samples: number;
  };
  collectedFeedback: {
    difficulties: string[];
    confusingTerms: string[];
    confusingUiElements: string[];
    suggestions: string[];
    comments: string[];
  };
  rejectedSessions: RejectedSession[];
  findings: string[];
}
