import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FindingOrigin } from '../../verification/types';
import { isUs05Status, type Us05VerificationStatus } from './categories';
import type {
  GroundTruthChecklistItem,
  GroundTruthDocumentRef,
  GroundTruthFinding,
  LoadedUs05Dataset,
  LoadedUs05Scenario,
} from './types';

export class Us05DatasetLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Us05DatasetLoadError';
  }
}

export function defaultDatasetRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/generated');
}

export function defaultOutputRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/evaluation-results/us05');
}

export async function loadUs05Dataset(
  datasetRoot: string,
  options: { verifyHashes?: boolean } = {},
): Promise<LoadedUs05Dataset> {
  const resolvedRoot = path.resolve(datasetRoot);
  const index = await readJson<{
    datasetVersion: string;
    seed: number;
    referenceDate: string;
    scenarios: Array<{ scenarioId: string; groundTruthPath: string }>;
  }>(path.join(resolvedRoot, 'index.json'));

  if (!Array.isArray(index.scenarios) || index.scenarios.length === 0) {
    throw new Us05DatasetLoadError(`Dataset index has no scenarios: ${resolvedRoot}`);
  }

  const scenarios: LoadedUs05Scenario[] = [];
  for (const scenarioRef of index.scenarios) {
    const groundTruthPath = path.join(resolvedRoot, scenarioRef.groundTruthPath);
    const raw = await readJson<Record<string, unknown>>(groundTruthPath);
    const scenario = parseScenario(raw, groundTruthPath);
    if (scenario.scenarioId !== scenarioRef.scenarioId) {
      throw new Us05DatasetLoadError(
        `Scenario ID mismatch in ${groundTruthPath}: expected ${scenarioRef.scenarioId}, found ${scenario.scenarioId}`,
      );
    }

    const documents = [];
    for (const document of scenario.documents) {
      const absoluteInputPath = path.join(resolvedRoot, document.relativeInputPath);
      let buffer: Buffer;
      try {
        buffer = await fs.readFile(absoluteInputPath);
      } catch {
        throw new Us05DatasetLoadError(
          `Missing input file for ${document.documentId}: ${absoluteInputPath}`,
        );
      }
      if (options.verifyHashes !== false) {
        const actualHash = createHash('sha256').update(buffer).digest('hex');
        if (actualHash !== document.sha256) {
          throw new Us05DatasetLoadError(
            `Hash mismatch for ${document.documentId}: ground truth ${document.sha256}, file ${actualHash}`,
          );
        }
      }
      documents.push({ ...document, absoluteInputPath });
    }

    scenarios.push({ ...scenario, documents });
  }

  return {
    datasetRoot: resolvedRoot,
    datasetVersion: index.datasetVersion,
    seed: index.seed,
    referenceDate: index.referenceDate,
    scenarios,
  };
}

async function readJson<T>(filePath: string): Promise<T> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch {
    throw new Us05DatasetLoadError(`Unable to read JSON file: ${filePath}`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Us05DatasetLoadError(`Invalid JSON file: ${filePath}`);
  }
}

function parseScenario(raw: Record<string, unknown>, sourcePath: string): LoadedUs05Scenario {
  const profileRaw = asRecord(raw.fictionalSupplierProfile, 'fictionalSupplierProfile', sourcePath);
  const documentsRaw = raw.documents;
  const findingsRaw = raw.expectedVerificationResults;
  const checklistRaw = raw.expectedChecklistReferences;
  if (!Array.isArray(documentsRaw) || !Array.isArray(findingsRaw) || !Array.isArray(checklistRaw)) {
    throw new Us05DatasetLoadError(
      `Scenario is missing documents or verification labels: ${sourcePath}`,
    );
  }

  return {
    datasetVersion: stringField(raw.datasetVersion, 'datasetVersion', sourcePath),
    seed: numberField(raw.seed, 'seed', sourcePath),
    referenceDate: stringField(raw.referenceDate, 'referenceDate', sourcePath),
    scenarioId: stringField(raw.scenarioId, 'scenarioId', sourcePath),
    category: stringField(raw.category, 'category', sourcePath),
    title: stringField(raw.title, 'title', sourcePath),
    profile: {
      legalName: stringField(profileRaw.legalName, 'legalName', sourcePath),
      tradingName: nullableString(profileRaw.tradingName),
      registrationNumber: nullableString(profileRaw.registrationNumber),
    },
    requiredDocumentTypes: stringArray(
      raw.requiredDocumentTypes,
      'requiredDocumentTypes',
      sourcePath,
    ),
    documents: documentsRaw.map((document, index) =>
      parseDocument(document, `${sourcePath} documents[${index}]`),
    ),
    expectedVerificationResults: findingsRaw.map((finding, index) =>
      parseFinding(finding, `${sourcePath} expectedVerificationResults[${index}]`),
    ),
    expectedChecklistReferences: checklistRaw.map((item, index) =>
      parseChecklist(item, `${sourcePath} expectedChecklistReferences[${index}]`),
    ),
    mutation: raw.mutation ?? null,
  };
}

function parseDocument(
  raw: unknown,
  sourcePath: string,
): GroundTruthDocumentRef & { absoluteInputPath: string } {
  const record = asRecord(raw, 'document', sourcePath);
  return {
    documentId: stringField(record.documentId, 'documentId', sourcePath),
    filename: stringField(record.filename, 'filename', sourcePath),
    relativeInputPath: stringField(record.relativeInputPath, 'relativeInputPath', sourcePath),
    mimeType: stringField(record.mimeType, 'mimeType', sourcePath),
    sha256: stringField(record.sha256, 'sha256', sourcePath),
    selectedDocumentType: stringField(
      record.selectedDocumentType,
      'selectedDocumentType',
      sourcePath,
    ),
    expectedClassification: stringField(
      record.expectedClassification,
      'expectedClassification',
      sourcePath,
    ),
    absoluteInputPath: '',
  };
}

function parseFinding(raw: unknown, sourcePath: string): GroundTruthFinding {
  const record = asRecord(raw, 'finding', sourcePath);
  return {
    findingId: stringField(record.findingId, 'findingId', sourcePath),
    status: statusField(record.status, sourcePath),
    origin: originField(record.origin, sourcePath),
    explanation: stringField(record.explanation, 'explanation', sourcePath),
  };
}

function parseChecklist(raw: unknown, sourcePath: string): GroundTruthChecklistItem {
  const record = asRecord(raw, 'checklist', sourcePath);
  return {
    checklistItemId: stringField(record.checklistItemId, 'checklistItemId', sourcePath),
    title: stringField(record.title, 'title', sourcePath),
    documentTypeCode: nullableString(record.documentTypeCode),
    expectedStatus: statusField(record.expectedStatus, sourcePath),
    explanation: stringField(record.explanation, 'explanation', sourcePath),
  };
}

function asRecord(value: unknown, key: string, sourcePath: string): Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    throw new Us05DatasetLoadError(`Expected object ${key} in ${sourcePath}`);
  }
  return value as Record<string, unknown>;
}

function stringField(value: unknown, key: string, sourcePath: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Us05DatasetLoadError(`Expected string ${key} in ${sourcePath}`);
  }
  return value;
}

function numberField(value: unknown, key: string, sourcePath: string): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new Us05DatasetLoadError(`Expected number ${key} in ${sourcePath}`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function stringArray(value: unknown, key: string, sourcePath: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Us05DatasetLoadError(`Expected string array ${key} in ${sourcePath}`);
  }
  return value as string[];
}

function statusField(value: unknown, sourcePath: string): Us05VerificationStatus {
  if (typeof value !== 'string' || !isUs05Status(value)) {
    throw new Us05DatasetLoadError(`Unsupported verification status in ${sourcePath}`);
  }
  return value;
}

function originField(value: unknown, sourcePath: string): FindingOrigin {
  if (value !== 'DETERMINISTIC_RULE' && value !== 'AI_INTERPRETATION') {
    throw new Us05DatasetLoadError(`Unsupported finding origin in ${sourcePath}`);
  }
  return value;
}
