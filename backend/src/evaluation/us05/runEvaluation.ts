import fs from 'node:fs/promises';
import { identifyDocumentType } from '../../extraction/classifier';
import { parseDocumentBuffer } from '../../extraction/documentParser';
import { extractFieldsFromPages } from '../../extraction/fieldExtractor';
import type { OcrProvider } from '../../extraction/ocrProvider';
import type { LlmService } from '../../llm/llmClient';
import type { SemanticRetrievalService } from '../../rag/retrievalService';
import type { DeterministicDocumentInput } from '../../verification/deterministicRules';
import { buildSupplierVerificationReport } from '../../verification/verificationEngine';
import { FINDING_CATEGORY_BY_ID, isIssueStatus, type Us05Category } from './categories';
import { evaluateItem } from './compare';
import { loadUs05Dataset } from './loadDataset';
import {
  US05_METRIC_DEFINITIONS,
  binaryOutcome,
  calculateUs05Metrics,
  packetStatusFromItems,
} from './metrics';
import type {
  ItemEvaluation,
  LoadedUs05Scenario,
  PacketEvaluation,
  Us05EvaluationResult,
} from './types';

export interface RunUs05EvaluationOptions {
  datasetRoot: string;
  ocrEnabled?: boolean;
  ocrProvider?: OcrProvider;
  verifyHashes?: boolean;
  llmService?: LlmService | null;
  llmProviderLabel?: string;
}

const offlineRetrievalService = {
  async retrieveForChecklistVerification() {
    return {
      status: 'empty' as const,
      hasSufficientContext: false,
      query: '',
      topK: 3,
      minSimilarity: 0,
      chunks: [],
      message: 'Evaluation run uses offline retrieval and does not require Qdrant.',
    };
  },
} as unknown as SemanticRetrievalService;

export async function runUs05Evaluation(
  options: RunUs05EvaluationOptions,
): Promise<Us05EvaluationResult> {
  const verifyHashes = options.verifyHashes !== false;
  const dataset = await loadUs05Dataset(options.datasetRoot, { verifyHashes });
  const llmAssistedEvaluated = Boolean(options.llmService);
  const items: ItemEvaluation[] = [];
  const packets: PacketEvaluation[] = [];

  for (const scenario of dataset.scenarios) {
    const evaluated = await evaluateScenario(scenario, dataset.referenceDate, options);
    items.push(...evaluated.items);
    packets.push(evaluated.packet);
  }

  const metrics = calculateUs05Metrics(items, packets);

  return {
    metadata: {
      story: 'US-05',
      generatedAt: new Date().toISOString(),
      datasetRoot: dataset.datasetRoot,
      datasetVersion: dataset.datasetVersion,
      seed: dataset.seed,
      referenceDate: dataset.referenceDate,
      pipeline: {
        extraction: 'parseDocumentBuffer → identifyDocumentType → extractFieldsFromPages',
        verification: 'buildSupplierVerificationReport',
        llmProvider: options.llmProviderLabel ?? (llmAssistedEvaluated ? 'enabled' : 'disabled'),
        llmAssistedEvaluated,
        ocrEnabled: options.ocrEnabled ?? true,
      },
      scenarioCount: dataset.scenarios.length,
      hashVerification: verifyHashes ? 'passed' : 'skipped',
      disclaimer:
        'Results compare live verification output with synthetic ground-truth labels. Simulated document alterations are test scenarios, not proof of general fraud-detection capability.',
    },
    metrics,
    items,
    packets,
    falsePositiveFlags: items.filter((item) => item.falsePositiveFlag),
    missedInconsistencies: items.filter((item) => item.missedInconsistency),
    ambiguousMatching: items.filter((item) => item.ambiguousOrMissingGold),
    unsupportedConfirmedFindings: items.filter((item) => item.unsupportedConfirmed),
    definitions: US05_METRIC_DEFINITIONS,
  };
}

async function evaluateScenario(
  scenario: LoadedUs05Scenario,
  referenceDate: string,
  options: RunUs05EvaluationOptions,
): Promise<{ items: ItemEvaluation[]; packet: PacketEvaluation }> {
  const activeDocuments: DeterministicDocumentInput[] = [];

  for (const document of scenario.documents) {
    const buffer = await fs.readFile(document.absoluteInputPath);
    const parsed = await parseDocumentBuffer(buffer, document.mimeType, {
      ocrProvider: options.ocrProvider,
      ocrEnabled: options.ocrEnabled,
    });
    const classification = identifyDocumentType(parsed.normalizedText);
    const fields = extractFieldsFromPages(parsed.pages, classification.detectedType);
    activeDocuments.push({
      id: document.documentId,
      originalFilename: document.filename,
      selectedDocumentTypeCode: document.selectedDocumentType,
      detectedDocumentType: classification.detectedType,
      extractionCompleted: true,
      fields: fields.map((field) => ({
        fieldKey: field.fieldKey,
        status: field.status,
        value: field.value,
        normalizedValue: field.normalizedValue,
        pageNumber: field.pageNumber,
        evidenceExcerpt: field.evidenceExcerpt,
        ambiguityReason: field.ambiguityReason,
      })),
    });
  }

  const report = await buildSupplierVerificationReport(
    {
      supplierId: scenario.scenarioId,
      profile: scenario.profile,
      requiredDocumentTypeCodes: scenario.requiredDocumentTypes,
      activeDocuments,
      checklistItems: scenario.expectedChecklistReferences.map((item) => ({
        id: item.checklistItemId,
        title: item.title,
        criteria: item.explanation,
        documentTypeCode: item.documentTypeCode,
      })),
      referenceDate: new Date(`${referenceDate}T00:00:00.000Z`),
    },
    {
      retrievalService: offlineRetrievalService,
      llmService: options.llmService ?? null,
    },
  );

  const items: ItemEvaluation[] = [];
  const findingsById = new Map(
    report.deterministicFindings.map((finding) => [finding.findingId, finding]),
  );

  for (const expected of scenario.expectedVerificationResults) {
    const predicted = findingsById.get(expected.findingId);
    const category = FINDING_CATEGORY_BY_ID[expected.findingId];
    if (!category) {
      continue;
    }
    items.push(
      evaluateItem({
        scenarioId: scenario.scenarioId,
        scenarioCategory: scenario.category,
        itemId: expected.findingId,
        itemKind: 'finding',
        category,
        track: predicted?.origin ?? 'DETERMINISTIC_RULE',
        expectedStatus: expected.status,
        predictedStatus: predicted?.status ?? 'MISSING',
        expectedOrigin: expected.origin,
        predictedOrigin: predicted?.origin ?? null,
        explanation: expected.explanation,
        predictedExplanation:
          predicted?.explanation ?? 'Finding was not produced by the verification engine.',
      }),
    );
  }

  const checklistById = new Map(
    report.checklistEvaluations.map((item) => [item.checklistItemId, item]),
  );
  for (const expected of scenario.expectedChecklistReferences) {
    const predicted = checklistById.get(expected.checklistItemId);
    items.push(
      evaluateItem({
        scenarioId: scenario.scenarioId,
        scenarioCategory: scenario.category,
        itemId: expected.checklistItemId,
        itemKind: 'checklist',
        category: 'checklist_requirement_matching',
        track: predicted?.origin ?? 'DETERMINISTIC_RULE',
        expectedStatus: expected.expectedStatus,
        predictedStatus: predicted?.status ?? 'MISSING',
        expectedOrigin: null,
        predictedOrigin: predicted?.origin ?? null,
        explanation: expected.explanation,
        predictedExplanation: predicted?.explanation ?? 'Checklist item was not evaluated.',
      }),
    );
  }

  const expectedStatuses = [
    ...scenario.expectedVerificationResults.map((finding) => finding.status),
    ...scenario.expectedChecklistReferences.map((item) => item.expectedStatus),
  ];
  const predictedStatuses = [
    ...report.deterministicFindings.map((finding) => finding.status),
    ...report.checklistEvaluations.map((item) => item.status),
  ];
  const expectedPacketStatus = packetStatusFromItems(expectedStatuses);
  const predictedPacketStatus = packetStatusFromItems(predictedStatuses);
  const exactPacketMatch = items.every((item) => item.exactStatusMatch);

  return {
    items,
    packet: {
      scenarioId: scenario.scenarioId,
      scenarioCategory: scenario.category,
      title: scenario.title,
      expectedPacketStatus,
      predictedPacketStatus,
      exactItemMatches: items.filter((item) => item.exactStatusMatch).length,
      itemCount: items.length,
      exactPacketMatch,
      binaryOutcome: binaryOutcome(
        isIssueStatus(expectedPacketStatus),
        isIssueStatus(predictedPacketStatus),
      ),
      falsePositiveFlag:
        !isIssueStatus(expectedPacketStatus) && isIssueStatus(predictedPacketStatus),
      missedInconsistency: expectedPacketStatus === 'FAIL' && predictedPacketStatus !== 'FAIL',
      advisoryOnly: report.advisoryOnly,
      humanDecisionRequired: report.humanDecisionRequired,
      deterministicFindingCount: report.summary.deterministicFindings,
      aiInterpretationCount: report.summary.aiInterpretations,
    },
  };
}

export function categoryForFinding(findingId: string): Us05Category | null {
  return FINDING_CATEGORY_BY_ID[findingId] ?? null;
}
