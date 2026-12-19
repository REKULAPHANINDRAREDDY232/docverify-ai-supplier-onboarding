import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { US04_FIELD_KEYS, isUs04FieldKey, isUs04FieldStatus } from './fields';
import type {
  DatasetIndex,
  GroundTruthDocument,
  GroundTruthField,
  GroundTruthScenario,
  LoadedDataset,
  LoadedEvaluationDocument,
} from './types';

export class DatasetLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatasetLoadError';
  }
}

export function defaultDatasetRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/generated');
}

export function defaultOutputRoot(): string {
  return path.resolve(__dirname, '../../../../datasets/phase4-synthetic/evaluation-results/us04');
}

export async function loadUs04Dataset(
  datasetRoot: string,
  options: { verifyHashes?: boolean } = {},
): Promise<LoadedDataset> {
  const resolvedRoot = path.resolve(datasetRoot);
  const index = await readJson<DatasetIndex>(path.join(resolvedRoot, 'index.json'));
  if (!Array.isArray(index.scenarios) || index.scenarios.length === 0) {
    throw new DatasetLoadError(`Dataset index has no scenarios: ${resolvedRoot}`);
  }

  const scenarios: GroundTruthScenario[] = [];
  const documents: LoadedEvaluationDocument[] = [];

  for (const scenarioRef of index.scenarios) {
    const groundTruthPath = path.join(resolvedRoot, scenarioRef.groundTruthPath);
    const scenario = parseScenario(await readJson<unknown>(groundTruthPath), groundTruthPath);
    if (scenario.scenarioId !== scenarioRef.scenarioId) {
      throw new DatasetLoadError(
        `Scenario ID mismatch in ${groundTruthPath}: expected ${scenarioRef.scenarioId}, found ${scenario.scenarioId}`,
      );
    }
    scenarios.push(scenario);

    for (const document of scenario.documents) {
      const absoluteInputPath = path.join(resolvedRoot, document.relativeInputPath);
      let buffer: Buffer;
      try {
        buffer = await fs.readFile(absoluteInputPath);
      } catch {
        throw new DatasetLoadError(
          `Missing input file for ${document.documentId}: ${absoluteInputPath}`,
        );
      }

      if (options.verifyHashes !== false) {
        const actualHash = sha256Hex(buffer);
        if (actualHash !== document.sha256) {
          throw new DatasetLoadError(
            `Hash mismatch for ${document.documentId}: ground truth ${document.sha256}, file ${actualHash}`,
          );
        }
      }

      documents.push({
        scenarioId: scenario.scenarioId,
        category: scenario.category,
        documentId: document.documentId,
        filename: document.filename,
        relativeInputPath: document.relativeInputPath,
        absoluteInputPath,
        mimeType: document.mimeType,
        sha256: document.sha256,
        expectedClassification: document.expectedClassification,
        expectedExtractedFields: document.expectedExtractedFields,
      });
    }
  }

  return {
    datasetRoot: resolvedRoot,
    datasetVersion: index.datasetVersion,
    seed: index.seed,
    referenceDate: index.referenceDate,
    scenarios,
    documents,
  };
}

export function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function readJson<T>(filePath: string): Promise<T> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch {
    throw new DatasetLoadError(`Unable to read JSON file: ${filePath}`);
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new DatasetLoadError(`Invalid JSON file: ${filePath}`);
  }
}

function parseScenario(raw: unknown, sourcePath: string): GroundTruthScenario {
  if (!raw || typeof raw !== 'object') {
    throw new DatasetLoadError(`Ground-truth scenario is not an object: ${sourcePath}`);
  }

  const record = raw as Record<string, unknown>;
  const documentsRaw = record.documents;
  if (!Array.isArray(documentsRaw)) {
    throw new DatasetLoadError(`Ground-truth scenario is missing documents: ${sourcePath}`);
  }

  return {
    datasetVersion: stringField(record.datasetVersion, 'datasetVersion', sourcePath),
    seed: numberField(record.seed, 'seed', sourcePath),
    referenceDate: stringField(record.referenceDate, 'referenceDate', sourcePath),
    scenarioId: stringField(record.scenarioId, 'scenarioId', sourcePath),
    category: stringField(record.category, 'category', sourcePath),
    title: stringField(record.title, 'title', sourcePath),
    documents: documentsRaw.map((document, index) =>
      parseDocument(document, `${sourcePath} documents[${index}]`),
    ),
  };
}

function parseDocument(raw: unknown, sourcePath: string): GroundTruthDocument {
  if (!raw || typeof raw !== 'object') {
    throw new DatasetLoadError(`Ground-truth document is not an object: ${sourcePath}`);
  }
  const record = raw as Record<string, unknown>;
  const fieldsRaw = record.expectedExtractedFields;
  if (!fieldsRaw || typeof fieldsRaw !== 'object') {
    throw new DatasetLoadError(`Document is missing expectedExtractedFields: ${sourcePath}`);
  }

  const fieldsRecord = fieldsRaw as Record<string, unknown>;
  const expectedExtractedFields = {} as GroundTruthDocument['expectedExtractedFields'];
  for (const fieldKey of US04_FIELD_KEYS) {
    expectedExtractedFields[fieldKey] = parseField(
      fieldsRecord[fieldKey],
      `${sourcePath}.${fieldKey}`,
    );
  }

  for (const extraKey of Object.keys(fieldsRecord)) {
    if (!isUs04FieldKey(extraKey)) {
      throw new DatasetLoadError(`Unexpected field key ${extraKey} in ${sourcePath}`);
    }
  }

  return {
    documentId: stringField(record.documentId, 'documentId', sourcePath),
    filename: stringField(record.filename, 'filename', sourcePath),
    relativeInputPath: stringField(record.relativeInputPath, 'relativeInputPath', sourcePath),
    mimeType: stringField(record.mimeType, 'mimeType', sourcePath),
    sha256: stringField(record.sha256, 'sha256', sourcePath),
    expectedClassification: stringField(
      record.expectedClassification,
      'expectedClassification',
      sourcePath,
    ),
    expectedExtractedFields,
  };
}

function parseField(raw: unknown, sourcePath: string): GroundTruthField {
  if (!raw || typeof raw !== 'object') {
    throw new DatasetLoadError(`Missing ground-truth field: ${sourcePath}`);
  }
  const record = raw as Record<string, unknown>;
  const status = stringField(record.status, 'status', sourcePath);
  if (!isUs04FieldStatus(status)) {
    throw new DatasetLoadError(`Unsupported field status ${status} in ${sourcePath}`);
  }

  return {
    status,
    value: nullableString(record.value),
    normalizedValue: nullableString(record.normalizedValue),
    pageNumber: nullableNumber(record.pageNumber),
    evidenceExcerpt: nullableString(record.evidenceExcerpt),
    ambiguityReason: nullableString(record.ambiguityReason),
    candidates: Array.isArray(record.candidates)
      ? record.candidates.filter((item): item is string => typeof item === 'string')
      : null,
  };
}

function stringField(value: unknown, key: string, sourcePath: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DatasetLoadError(`Expected string ${key} in ${sourcePath}`);
  }
  return value;
}

function numberField(value: unknown, key: string, sourcePath: string): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new DatasetLoadError(`Expected number ${key} in ${sourcePath}`);
  }
  return value;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}
