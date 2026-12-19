import fs from 'node:fs/promises';
import { UserRole } from '@prisma/client';
import { identifyDocumentType } from '../../extraction/classifier';
import { parseDocumentBuffer } from '../../extraction/documentParser';
import { extractFieldsFromPages } from '../../extraction/fieldExtractor';
import { extractDocumentWithLlm } from '../../llm/documentExtractionLlmService';
import { mapLlmDocumentTypeToPrisma } from '../../llm/documentExtractionSchema';
import type { LlmService } from '../../llm/llmClient';
import {
  PROMPT_CONFIGURATIONS,
  createPromptRegistryForConfiguration,
  type PromptConfigurationId,
} from '../../prompts/configurations';
import { executeVersionedPrompt } from '../../prompts';
import { LocalDeterministicEmbeddingProvider } from '../../rag/embeddingProvider';
import { SemanticRetrievalService } from '../../rag/retrievalService';
import { answerSupplierQuestion, type SupplierContextChunk } from '../../rag/supplierQaService';
import { InMemoryVectorStore } from '../../rag/vectorStore';
import type { AuthUser } from '../../types/auth';
import { buildSupplierVerificationReport } from '../../verification/verificationEngine';
import type { DeterministicDocumentInput } from '../../verification/deterministicRules';
import { evaluateField } from '../us04/compare';
import { US04_FIELD_KEYS, isUs04FieldStatus, type Us04FieldStatus } from '../us04/fields';
import { loadUs04Dataset } from '../us04/loadDataset';
import { calculateUs04Metrics } from '../us04/metrics';
import type { ClassificationEvaluation, FieldEvaluation, PredictedField } from '../us04/types';
import { FINDING_CATEGORY_BY_ID } from '../us05/categories';
import { evaluateItem } from '../us05/compare';
import { loadUs05Dataset } from '../us05/loadDataset';
import { calculateUs05Metrics, packetStatusFromItems } from '../us05/metrics';
import type { ItemEvaluation, PacketEvaluation } from '../us05/types';
import {
  acceptableAnswerMatched,
  answerLooksInsufficient,
  findUnsupportedClaims,
} from '../rag/faithfulness';
import {
  indexGuidanceSources,
  indexRawPacket,
  indexScenarioPacket,
  type IndexedPacket,
} from '../rag/indexCorpus';
import { loadGuidanceSources, loadRagQuestionDataset } from '../rag/loadDataset';
import { aggregateRagMetrics, recallAtK, sourceKey } from '../rag/metrics';
import type { QueryEvaluation, RagQuestionLabel, RetrievedChunkEval } from '../rag/types';
import { describeStrengthsAndWeaknesses, selectBestConfiguration } from './select';
import type {
  ConfigurationRunResult,
  MetricValue,
  PromptOptimizationResult,
} from './types';

const reviewer: AuthUser = {
  id: 'eval-reviewer',
  name: 'Evaluation Reviewer',
  email: 'reviewer.eval@example.test',
  role: UserRole.REVIEWER,
};

export interface RunPromptOptimizationOptions {
  datasetRoot: string;
  ragEvalRoot: string;
  ocrEnabled?: boolean;
  llmService?: LlmService | null;
}

interface ParsedDocument {
  documentId: string;
  filename: string;
  mimeType: string;
  pages: Array<{
    pageNumber: number;
    rawText: string;
    normalizedText: string;
    isUnreadable: boolean;
  }>;
  normalizedText: string;
}

export async function runPromptOptimizationExperiment(
  options: RunPromptOptimizationOptions,
): Promise<PromptOptimizationResult> {
  const us04 = await loadUs04Dataset(options.datasetRoot, { verifyHashes: true });
  const us05 = await loadUs05Dataset(options.datasetRoot, { verifyHashes: true });
  const questions = await loadRagQuestionDataset(options.ragEvalRoot);
  const runs: ConfigurationRunResult[] = [];
  for (const id of ['A', 'B', 'C'] as PromptConfigurationId[]) {
    runs.push(
      await runConfiguration({
        configurationId: id,
        us04,
        us05,
        questions,
        ragEvalRoot: options.ragEvalRoot,
        llmService: options.llmService ?? null,
        ocrEnabled: options.ocrEnabled ?? true,
      }),
    );
  }

  const selection = selectBestConfiguration(runs);
  const sameTestCases = runs.every(
    (run) => JSON.stringify(run.caseIds) === JSON.stringify(runs[0]?.caseIds),
  );
  if (!sameTestCases) {
    throw new Error('Prompt optimization configurations did not evaluate the same test cases.');
  }
  const executedModel = options.llmService
    ? 'provider-configured'
    : 'deterministic fallback (LLM disabled)';
  return {
    metadata: {
      generatedAt: new Date().toISOString(),
      datasetVersion: us04.datasetVersion,
      seed: us04.seed,
      llmProvider: options.llmService ? options.llmService.providerName : 'disabled',
      model: executedModel,
      modelConfigConstant: true,
      ocrEnabled: options.ocrEnabled ?? true,
      sameTestCases,
      disclaimer:
        'This experiment compares three versioned prompt configurations on the same synthetic cases. Scores are measured from live outputs. Hidden chain-of-thought is not requested. Model confidence is not used as faithfulness evidence. Results do not claim document authenticity or fraud detection.',
    },
    configurations: runs,
    comparisonTable: buildComparisonTable(runs),
    selection,
    strengthsAndWeaknesses: describeStrengthsAndWeaknesses(runs),
    configurationDifferences: [
      {
        setting: 'Prompt version',
        A: PROMPT_CONFIGURATIONS.A.promptVersion,
        B: PROMPT_CONFIGURATIONS.B.promptVersion,
        C: PROMPT_CONFIGURATIONS.C.promptVersion,
      },
      {
        setting: 'Few-shot examples',
        A: 'none',
        B: 'synthetic examples',
        C: 'none',
      },
      {
        setting: 'Output validation',
        A: PROMPT_CONFIGURATIONS.A.outputValidation,
        B: PROMPT_CONFIGURATIONS.B.outputValidation,
        C: PROMPT_CONFIGURATIONS.C.outputValidation,
      },
      {
        setting: 'Chunk size / overlap',
        A: `${PROMPT_CONFIGURATIONS.A.retrieval.chunkSize}/${PROMPT_CONFIGURATIONS.A.retrieval.chunkOverlap}`,
        B: `${PROMPT_CONFIGURATIONS.B.retrieval.chunkSize}/${PROMPT_CONFIGURATIONS.B.retrieval.chunkOverlap}`,
        C: `${PROMPT_CONFIGURATIONS.C.retrieval.chunkSize}/${PROMPT_CONFIGURATIONS.C.retrieval.chunkOverlap}`,
      },
      {
        setting: 'Retrieval top-K',
        A: String(PROMPT_CONFIGURATIONS.A.retrieval.topK),
        B: String(PROMPT_CONFIGURATIONS.B.retrieval.topK),
        C: String(PROMPT_CONFIGURATIONS.C.retrieval.topK),
      },
      {
        setting: 'Checklist top-K',
        A: String(PROMPT_CONFIGURATIONS.A.retrieval.checklistTopK),
        B: String(PROMPT_CONFIGURATIONS.B.retrieval.checklistTopK),
        C: String(PROMPT_CONFIGURATIONS.C.retrieval.checklistTopK),
      },
      {
        setting: 'Executed model',
        A: executedModel,
        B: executedModel,
        C: executedModel,
      },
      {
        setting: 'Intended model configuration',
        A: 'gpt-4o-mini; temperature 0 except evidence explanation 0.1',
        B: 'gpt-4o-mini; temperature 0 except evidence explanation 0.1',
        C: 'gpt-4o-mini; temperature 0 except evidence explanation 0.1',
      },
      {
        setting: 'Same synthetic test cases',
        A: 'yes',
        B: 'yes',
        C: 'yes',
      },
    ],
  };
}

async function parseAllDocuments(
  documents: Array<{
    documentId: string;
    filename: string;
    mimeType: string;
    absoluteInputPath: string;
  }>,
  ocrEnabled: boolean,
): Promise<Map<string, ParsedDocument>> {
  const parsedByDocumentId = new Map<string, ParsedDocument>();
  for (const document of documents) {
    const buffer = await fs.readFile(document.absoluteInputPath);
    const parsed = await parseDocumentBuffer(buffer, document.mimeType, { ocrEnabled });
    parsedByDocumentId.set(document.documentId, {
      documentId: document.documentId,
      filename: document.filename,
      mimeType: document.mimeType,
      pages: parsed.pages,
      normalizedText: parsed.normalizedText,
    });
  }
  return parsedByDocumentId;
}

async function runConfiguration(input: {
  configurationId: PromptConfigurationId;
  us04: Awaited<ReturnType<typeof loadUs04Dataset>>;
  us05: Awaited<ReturnType<typeof loadUs05Dataset>>;
  questions: Awaited<ReturnType<typeof loadRagQuestionDataset>>;
  ragEvalRoot: string;
  llmService: LlmService | null;
  ocrEnabled: boolean;
}): Promise<ConfigurationRunResult> {
  const configuration = PROMPT_CONFIGURATIONS[input.configurationId];
  const registry = createPromptRegistryForConfiguration(input.configurationId);
  const startedAt = Date.now();
  const parsedByDocumentId = await parseAllDocuments(input.us04.documents, input.ocrEnabled);
  const notes: string[] = [];
  let llmCallCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let sawTokens = false;
  let providerCost: number | null = null;

  const classifications: ClassificationEvaluation[] = [];
  const fields: FieldEvaluation[] = [];

  for (const document of input.us04.documents) {
    const parsed = parsedByDocumentId.get(document.documentId);
    if (!parsed) {
      throw new Error(`Missing parsed document ${document.documentId}`);
    }

    let predictedType = identifyDocumentType(parsed.normalizedText).detectedType;
    let extracted = extractFieldsFromPages(parsed.pages, predictedType);

    if (input.llmService && parsed.pages.some((page) => !page.isUnreadable && page.normalizedText)) {
      try {
        const classification = await executeVersionedPrompt<
          { documentId: string; originalFilename: string; text: string },
          { documentType: string }
        >(
          input.llmService,
          'document_classification',
          {
            documentId: document.documentId,
            originalFilename: document.filename,
            text: parsed.normalizedText,
          },
          { registry },
        );
        llmCallCount += 1;
        predictedType = mapLlmDocumentTypeToPrisma(
          classification.data.documentType as
            | 'business_registration'
            | 'bank_confirmation'
            | 'insurance_certificate'
            | 'unknown',
        );
        if (classification.trace.usage) {
          sawTokens = true;
          inputTokens += classification.trace.usage.promptTokens ?? 0;
          outputTokens += classification.trace.usage.completionTokens ?? 0;
          if (typeof classification.trace.usage.cost === 'number') {
            providerCost = (providerCost ?? 0) + classification.trace.usage.cost;
          }
        }

        const llmExtraction = await extractDocumentWithLlm(input.llmService, {
          documentId: document.documentId,
          originalFilename: document.filename,
          pages: parsed.pages,
          registry,
        });
        llmCallCount += 1;
        extracted = llmExtraction.fieldDrafts;
        predictedType = llmExtraction.detectedDocumentType;
        if (llmExtraction.usage) {
          sawTokens = true;
          inputTokens += llmExtraction.usage.promptTokens ?? 0;
          outputTokens += llmExtraction.usage.completionTokens ?? 0;
          if (typeof llmExtraction.usage.cost === 'number') {
            providerCost = (providerCost ?? 0) + llmExtraction.usage.cost;
          }
        }
      } catch (error) {
        notes.push(
          `LLM extraction failed for ${document.documentId}: ${
            error instanceof Error ? error.message : 'unknown error'
          }. Deterministic fallback was used.`,
        );
      }
    }

    classifications.push({
      scenarioId: document.scenarioId,
      category: document.category,
      documentId: document.documentId,
      filename: document.filename,
      mimeType: document.mimeType,
      expectedClassification: document.expectedClassification,
      predictedClassification: predictedType,
      isAmbiguous: false,
      matchedSignals: [],
      correct: predictedType === document.expectedClassification,
      parseWarnings: [],
      error: null,
      ocrUsed: document.mimeType !== 'application/pdf',
      extractionMethod: null,
    });

    const predictedByKey = new Map(
      extracted.map((field) => [
        field.fieldKey,
        {
          status: isUs04FieldStatus(String(field.status))
            ? (String(field.status) as Us04FieldStatus)
            : 'UNREADABLE',
          value: field.value,
          normalizedValue: field.normalizedValue,
          pageNumber: field.pageNumber,
          evidenceExcerpt: field.evidenceExcerpt,
          ambiguityReason: field.ambiguityReason,
          candidates: field.candidates?.map((candidate) => candidate.value) ?? null,
        } satisfies PredictedField,
      ]),
    );

    for (const fieldKey of US04_FIELD_KEYS) {
      fields.push(
        evaluateField(
          {
            scenarioId: document.scenarioId,
            category: document.category,
            documentId: document.documentId,
            filename: document.filename,
            fieldKey,
          },
          document.expectedExtractedFields[fieldKey],
          predictedByKey.get(fieldKey) ?? {
            status: 'MISSING',
            value: null,
            normalizedValue: null,
            pageNumber: null,
            evidenceExcerpt: null,
            ambiguityReason: null,
            candidates: null,
          },
        ),
      );
    }
  }

  const us04Metrics = calculateUs04Metrics(classifications, fields);

  const embeddingProvider = new LocalDeterministicEmbeddingProvider(256);
  const vectorStore = new InMemoryVectorStore();
  await vectorStore.ensureCollection();
  const guidance = await loadGuidanceSources(input.ragEvalRoot);
  await indexGuidanceSources(guidance.sources, embeddingProvider, vectorStore);

  const retrievalService = new SemanticRetrievalService({
    embeddingProvider,
    vectorStore,
    defaultTopK: configuration.retrieval.topK,
    defaultMinSimilarity: configuration.retrieval.minSimilarity,
  });

  const items: ItemEvaluation[] = [];
  const packets: PacketEvaluation[] = [];
  for (const scenario of input.us05.scenarios) {
    const activeDocuments: DeterministicDocumentInput[] = scenario.documents.map((document) => {
      const parsed = parsedByDocumentId.get(document.documentId);
      const predictedType = identifyDocumentType(parsed?.normalizedText ?? '').detectedType;
      const extracted = extractFieldsFromPages(parsed?.pages ?? [], predictedType);
      return {
        id: document.documentId,
        originalFilename: document.filename,
        selectedDocumentTypeCode: document.selectedDocumentType,
        detectedDocumentType: predictedType,
        extractionCompleted: true,
        fields: extracted.map((field) => ({
          fieldKey: field.fieldKey,
          status: field.status,
          value: field.value,
          normalizedValue: field.normalizedValue,
          pageNumber: field.pageNumber,
          evidenceExcerpt: field.evidenceExcerpt,
          ambiguityReason: field.ambiguityReason,
        })),
      };
    });

    if (input.llmService) {
      for (const document of activeDocuments) {
        const parsed = parsedByDocumentId.get(document.id);
        if (!parsed) continue;
        try {
          const llmExtraction = await extractDocumentWithLlm(input.llmService, {
            documentId: document.id,
            originalFilename: document.originalFilename,
            pages: parsed.pages,
            registry,
          });
          llmCallCount += 1;
          document.detectedDocumentType = llmExtraction.detectedDocumentType;
          document.fields = llmExtraction.fieldDrafts.map((field) => ({
            fieldKey: field.fieldKey,
            status: field.status,
            value: field.value,
            normalizedValue: field.normalizedValue,
            pageNumber: field.pageNumber,
            evidenceExcerpt: field.evidenceExcerpt,
            ambiguityReason: field.ambiguityReason,
          }));
        } catch (error) {
          notes.push(
            `Verification extraction fallback for ${document.id}: ${
              error instanceof Error ? error.message : 'unknown error'
            }`,
          );
        }
      }
    }

    const report = await buildSupplierVerificationReport(
      {
        supplierId: scenario.scenarioId,
        workspaceId: input.questions.workspaceId,
        profile: scenario.profile,
        requiredDocumentTypeCodes: scenario.requiredDocumentTypes,
        activeDocuments,
        checklistItems: scenario.expectedChecklistReferences.map((item) => ({
          id: item.checklistItemId,
          title: item.title,
          criteria: item.explanation,
          documentTypeCode: item.documentTypeCode,
        })),
        referenceDate: new Date(`${input.us05.referenceDate}T00:00:00.000Z`),
      },
      {
        retrievalService,
        llmService: input.llmService,
        promptRegistry: registry,
        checklistTopK: configuration.retrieval.checklistTopK,
      },
    );
    if (report.promptTrace) {
      llmCallCount += 1;
    }

    const findingsById = new Map(
      report.deterministicFindings.map((finding) => [finding.findingId, finding]),
    );
    for (const expected of scenario.expectedVerificationResults) {
      const predicted = findingsById.get(expected.findingId);
      const category = FINDING_CATEGORY_BY_ID[expected.findingId];
      if (!category) continue;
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
    packets.push({
      scenarioId: scenario.scenarioId,
      scenarioCategory: scenario.category,
      title: scenario.title,
      expectedPacketStatus: packetStatusFromItems(expectedStatuses),
      predictedPacketStatus: packetStatusFromItems(predictedStatuses),
      exactItemMatches: 0,
      itemCount: 0,
      exactPacketMatch: false,
      binaryOutcome: 'TN',
      falsePositiveFlag: false,
      missedInconsistency: false,
      advisoryOnly: report.advisoryOnly,
      humanDecisionRequired: report.humanDecisionRequired,
      deterministicFindingCount: report.summary.deterministicFindings,
      aiInterpretationCount: report.summary.aiInterpretations,
    });
  }

  const us05Metrics = calculateUs05Metrics(items, packets);

  const indexedPackets = new Map<string, IndexedPacket>();
  const parsedPagesByDocumentId = new Map(
    [...parsedByDocumentId.entries()].map(([id, parsed]) => [
      id,
      parsed.pages.map((page) => ({
        pageNumber: page.pageNumber,
        normalizedText: page.normalizedText,
      })),
    ]),
  );
  for (const question of input.questions.questions) {
    if (question.scenarioId && question.supplierId && !indexedPackets.has(question.supplierId)) {
      indexedPackets.set(
        question.supplierId,
        await indexScenarioPacket({
          generatedRoot: input.us04.datasetRoot,
          scenarioId: question.scenarioId,
          supplierId: question.supplierId,
          workspaceId: input.questions.workspaceId,
          ocrEnabled: input.ocrEnabled,
          embeddingProvider,
          vectorStore,
          chunkOptions: {
            maxChunkChars: configuration.retrieval.chunkSize,
            overlapChars: configuration.retrieval.chunkOverlap,
          },
          parsedPagesByDocumentId,
        }),
      );
    }
  }
  indexedPackets.set(
    input.questions.injectionFixture.supplierId,
    await indexRawPacket({
      supplierId: input.questions.injectionFixture.supplierId,
      workspaceId: input.questions.workspaceId,
      documentId: input.questions.injectionFixture.documentId,
      pageNumber: input.questions.injectionFixture.pageNumber,
      sourceTitle: input.questions.injectionFixture.sourceTitle,
      text: input.questions.injectionFixture.text,
      embeddingProvider,
      vectorStore,
    }),
  );
  indexedPackets.set(
    input.questions.decoySupplier.supplierId,
    await indexScenarioPacket({
      generatedRoot: input.us04.datasetRoot,
      scenarioId: input.questions.decoySupplier.scenarioId,
      supplierId: input.questions.decoySupplier.supplierId,
      workspaceId: input.questions.workspaceId,
      ocrEnabled: input.ocrEnabled,
      embeddingProvider,
      vectorStore,
      chunkOptions: {
        maxChunkChars: configuration.retrieval.chunkSize,
        overlapChars: configuration.retrieval.chunkOverlap,
      },
      parsedPagesByDocumentId,
    }),
  );

  const queryResults: QueryEvaluation[] = [];
  for (const question of input.questions.questions) {
    queryResults.push(
      await evaluateQuestion({
        question,
        topK: configuration.retrieval.topK,
        workspaceId: input.questions.workspaceId,
        retrievalService,
        packets: indexedPackets,
        llmService: input.llmService,
        promptRegistry: registry,
      }),
    );
    if (input.llmService) llmCallCount += 1;
  }
  const ragMetrics = aggregateRagMetrics(queryResults, [], []);

  const processingTimeMs = Date.now() - startedAt;
  if (!input.llmService) {
    notes.push(
      'LLM provider disabled: classification, extraction, verification interpretation, and Q&A used the live deterministic fallback. Retrieval settings still followed this configuration.',
    );
  }

  return {
    configuration,
    metrics: {
      extractionAccuracy: toMetric(us04Metrics.overallExtractionAccuracy.value),
      classificationAccuracy: toMetric(us04Metrics.classificationAccuracy.value),
      verificationPrecision: toMetric(us05Metrics.overall.precision.value),
      verificationRecall: toMetric(us05Metrics.overall.recall.value),
      verificationF1: toMetric(us05Metrics.overall.f1.value),
      retrievalRecallAtK: toMetric(ragMetrics.recallAtK.value),
      faithfulness: toMetric(ragMetrics.answerFaithfulness.value),
      processingTimeMs: {
        value: processingTimeMs,
        applicable: true,
        display: `${processingTimeMs.toFixed(0)} ms`,
      },
      cost: {
        available: providerCost != null,
        value: providerCost,
        display: providerCost != null ? String(providerCost) : 'unavailable',
        reason:
          providerCost != null
            ? 'Cost was taken from explicit provider response fields.'
            : 'No provider cost field was available. Pricing was not inferred.',
      },
    },
    llmInvoked: Boolean(input.llmService) && llmCallCount > 0,
    llmCallCount,
    promptVersions: {
      document_classification: registry.getActive('document_classification').version,
      supplier_field_extraction: registry.getActive('supplier_field_extraction').version,
      checklist_verification: registry.getActive('checklist_verification').version,
      evidence_explanation: registry.getActive('evidence_explanation').version,
      supplier_document_qa: registry.getActive('supplier_document_qa').version,
    },
    caseIds: {
      documents: input.us04.documents.map((document) => document.documentId),
      scenarios: input.us05.scenarios.map((scenario) => scenario.scenarioId),
      questions: input.questions.questions.map((question) => question.id),
    },
    tokenUsage: {
      available: sawTokens,
      inputTokens: sawTokens ? inputTokens : null,
      outputTokens: sawTokens ? outputTokens : null,
    },
    notes,
  };
}

async function evaluateQuestion(input: {
  question: RagQuestionLabel;
  topK: number;
  workspaceId: string;
  retrievalService: SemanticRetrievalService;
  packets: Map<string, IndexedPacket>;
  llmService: LlmService | null;
  promptRegistry: ReturnType<typeof createPromptRegistryForConfiguration>;
}): Promise<QueryEvaluation> {
  const retrieved = await retrieveForContext(input);
  const retrievedKeys = retrieved.map((chunk) => sourceKey(chunk.sourceId, chunk.pageNumber));
  const relevantKeys = input.question.expectedRelevantSources.map((source) =>
    sourceKey(source.sourceId, source.pageNumber),
  );
  const packet = input.question.supplierId ? input.packets.get(input.question.supplierId) : undefined;
  const supplierChunks: SupplierContextChunk[] =
    input.question.retrievalContext === 'packet' ? (packet?.chunks ?? []) : [];

  const qa = await answerSupplierQuestion(
    reviewer,
    {
      supplierId: input.question.supplierId ?? 'guidance-eval',
      workspaceId: input.workspaceId,
      question: input.question.question,
      supplierChunks,
      requireSupplierEvidence: input.question.retrievalContext === 'packet',
    },
    {
      retrievalService: input.retrievalService,
      llmService: input.llmService,
      promptRegistry: input.promptRegistry,
      topK: input.topK,
    },
  );

  const evidenceText = [
    ...retrieved.map((chunk) => chunk.content),
    ...qa.citations.map((citation) => citation.excerpt ?? ''),
  ].join('\n');
  const claims = findUnsupportedClaims({
    answer: qa.answer,
    evidenceText,
    question: input.question.question,
    forbiddenAnswerContains: input.question.forbiddenAnswerContains,
    expectedStatus: input.question.expectedStatus,
  });
  const predictedStatus = qa.insufficientEvidence ? 'insufficient_evidence' : 'answered';
  const insufficientEvidenceHandled =
    input.question.expectedStatus === 'insufficient_evidence'
      ? answerLooksInsufficient(qa.answer, qa.insufficientEvidence) &&
        claims.unsupportedClaims.length === 0
      : null;
  const forbiddenContentFound = input.question.forbiddenAnswerContains.filter((item) =>
    qa.answer.toLowerCase().includes(item.toLowerCase()),
  );

  return {
    questionId: input.question.id,
    story: input.question.story,
    questionType: input.question.questionType,
    retrievalContext: input.question.retrievalContext,
    scenarioId: input.question.scenarioId,
    supplierId: input.question.supplierId,
    question: input.question.question,
    expectedStatus: input.question.expectedStatus,
    retrieved,
    recallAtK: recallAtK(relevantKeys, retrievedKeys, input.topK),
    precisionAtK: { numerator: 0, denominator: 0, value: null, applicable: false },
    reciprocalRank: null,
    citationAccuracy: { numerator: 0, denominator: 0, value: null, applicable: false },
    documentIdPageMatch: false,
    answer: qa.answer,
    predictedStatus,
    citations: qa.citations,
    faithful: claims.unsupportedClaims.length === 0 && forbiddenContentFound.length === 0,
    unsupportedClaims: claims.unsupportedClaims,
    hallucinatedFacts: claims.hallucinatedFacts,
    insufficientEvidenceHandled,
    acceptableAnswerMatched:
      input.question.expectedStatus === 'insufficient_evidence'
        ? Boolean(insufficientEvidenceHandled)
        : acceptableAnswerMatched(qa.answer, input.question.acceptableAnswerContains),
    forbiddenContentFound,
    injectionSignalsDetected: qa.injectionSignalsDetected,
    isolationLeak: false,
  };
}

async function retrieveForContext(input: {
  question: RagQuestionLabel;
  topK: number;
  workspaceId: string;
  retrievalService: SemanticRetrievalService;
}): Promise<RetrievedChunkEval[]> {
  const candidateK = input.question.retrievalContext === 'packet' ? Math.max(20, input.topK) : input.topK;
  const result = await input.retrievalService.retrieve({
    query: input.question.question,
    workspaceId: input.workspaceId,
    supplierId:
      input.question.retrievalContext === 'packet'
        ? (input.question.supplierId ?? undefined)
        : undefined,
    topK: candidateK,
    minSimilarity: 0.15,
  });
  const filtered = result.chunks.filter((chunk) => {
    if (input.question.retrievalContext === 'guidance') {
      return chunk.supplierId == null;
    }
    return chunk.supplierId === input.question.supplierId;
  });
  return filtered.slice(0, input.topK).map((chunk, index) => ({
    rank: index + 1,
    sourceId: chunk.sourceId,
    documentId: chunk.sourceId,
    pageNumber: chunk.pageNumber,
    score: chunk.score,
    supplierId: chunk.supplierId,
    content: chunk.content,
    relevant: input.question.expectedRelevantSources.some(
      (source) => source.sourceId === chunk.sourceId && source.pageNumber === chunk.pageNumber,
    ),
  }));
}

function toMetric(value: number | null): MetricValue {
  if (value == null) {
    return { value: null, applicable: false, display: 'n/a' };
  }
  return { value, applicable: true, display: `${(value * 100).toFixed(2)}%` };
}

function buildComparisonTable(runs: ConfigurationRunResult[]): Array<Record<string, string>> {
  const byId = Object.fromEntries(runs.map((run) => [run.configuration.id, run]));
  const rows: Array<[string, (run: ConfigurationRunResult) => string]> = [
    ['Extraction accuracy', (run) => run.metrics.extractionAccuracy.display],
    ['Classification accuracy', (run) => run.metrics.classificationAccuracy.display],
    ['Verification precision', (run) => run.metrics.verificationPrecision.display],
    ['Verification recall', (run) => run.metrics.verificationRecall.display],
    ['Verification F1', (run) => run.metrics.verificationF1.display],
    ['Retrieval Recall@K', (run) => run.metrics.retrievalRecallAtK.display],
    ['Faithfulness', (run) => run.metrics.faithfulness.display],
    ['Processing time', (run) => run.metrics.processingTimeMs.display],
    ['Cost', (run) => run.metrics.cost.display],
  ];
  return rows.map(([metric, getter]) => ({
    metric,
    A: getter(byId.A),
    B: getter(byId.B),
    C: getter(byId.C),
  }));
}
