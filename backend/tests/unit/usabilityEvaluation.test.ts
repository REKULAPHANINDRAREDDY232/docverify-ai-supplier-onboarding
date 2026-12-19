import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadUsabilitySessions } from '../../src/evaluation/usability/loadSessions';
import { evaluateUsabilitySessions } from '../../src/evaluation/usability/metrics';
import type { UsabilitySessionRecord } from '../../src/evaluation/usability/types';

function session(overrides: Partial<UsabilitySessionRecord> = {}): UsabilitySessionRecord {
  return {
    sessionId: 'S01',
    participantId: 'P01',
    persona: 'leena',
    consent: {
      given: true,
      recordedAt: '2026-12-19T12:00:00.000Z',
      facilitatorId: 'F01',
    },
    independentParticipant: true,
    developerSelfTest: false,
    environment: {
      uiUrl: 'http://localhost:3000',
      llmProvider: 'disabled',
      datasetVersion: '1.0.0',
    },
    tasks: [
      {
        taskId: 'L1',
        outcome: 'complete',
        assisted: false,
        timeOnTaskSeconds: 40,
        difficulties: [],
        observerNotes: null,
      },
      {
        taskId: 'L2',
        outcome: 'fail',
        assisted: false,
        timeOnTaskSeconds: 90,
        difficulties: ['Could not tell whether an update was needed'],
        observerNotes: null,
      },
    ],
    questionnaire: { seq_L1: 6 },
    qualitative: {
      difficulties: ['Could not tell whether an update was needed'],
      confusingTerms: ['Needs information'],
      confusingUiElements: [],
      suggestions: ['Show the missing document name next to the status'],
      comments: [],
    },
    ...overrides,
  };
}

describe('Usability evaluation compiler', () => {
  it('reports the test as not conducted when no sessions exist', () => {
    const result = evaluateUsabilitySessions([], []);
    expect(result.metadata.testStatus).toBe('not_conducted');
    expect(result.completion.overallRate).toBeNull();
    expect(result.collectedFeedback.suggestions).toEqual([]);
    expect(result.findings.join(' ')).toMatch(/not conducted/i);
  });

  it('excludes sessions without consent and developer self-tests', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usability-'));
    await fs.writeFile(
      path.join(dir, 'no-consent.json'),
      JSON.stringify(session({ consent: { given: false, recordedAt: '', facilitatorId: '' } })),
    );
    await fs.writeFile(
      path.join(dir, 'developer.json'),
      JSON.stringify(session({ sessionId: 'S02', developerSelfTest: true })),
    );
    const loaded = await loadUsabilitySessions(dir);
    expect(loaded.accepted).toHaveLength(0);
    expect(loaded.rejected).toHaveLength(2);
  });

  it('measures completion rate and time-on-task from consented session records', () => {
    const result = evaluateUsabilitySessions([session()], []);
    expect(result.metadata.testStatus).toBe('conducted');
    expect(result.completion.overallRate).toBe(0.5);
    expect(result.timeOnTask.overallMeanSeconds).toBe(65);
    expect(result.collectedFeedback.confusingTerms).toEqual(['Needs information']);
  });
});
