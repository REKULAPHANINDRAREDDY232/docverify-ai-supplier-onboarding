import fs from 'node:fs/promises';
import { UserRole } from '@prisma/client';
import { identifyDocumentType } from '../../extraction/classifier';
import { parseDocumentBuffer } from '../../extraction/documentParser';
import { extractFieldsFromPages } from '../../extraction/fieldExtractor';
import { defaultOcrProvider } from '../../extraction/ocrProvider';
import type { LlmService } from '../../llm/llmClient';
import { chunkPages } from '../../rag/chunker';
import {
  LocalDeterministicEmbeddingProvider,
  OpenAiCompatibleEmbeddingProvider,
  type EmbeddingProvider,
} from '../../rag/embeddingProvider';
import { SemanticRetrievalService } from '../../rag/retrievalService';
import { answerSupplierQuestion, type SupplierContextChunk } from '../../rag/supplierQaService';
import { InMemoryVectorStore } from '../../rag/vectorStore';
import type { AuthUser } from '../../types/auth';
import { buildSupplierVerificationReport } from '../../verification/verificationEngine';
import { indexGuidanceSources } from '../rag/indexCorpus';
import type { RagQuestionLabel } from '../rag/types';
import { InstrumentedEmbeddingProvider, UsageCollector, instrumentLlmService } from './instrument';
import { loadPerformanceDataset } from './loadDataset';
import {
  P95_MINIMUM_SAMPLE_SIZE,
  PERFORMANCE_METRIC_DEFINITIONS,
  divideCost,
  summarizeLatency,
  summarizeProviderCost,
  summarizeTokens,
} from './metrics';
import { sanitizePerformanceText } from './sanitize';
import { classifyFailure, elapsedMs, withTimeout } from './timing';
import type {
  FailureRecord,
  OperationSample,
  PacketCostSummary,
  PerformanceEvaluationResult,
  PerformanceOperation,
  ProcessingLocale,
} from './types';

const OPERATIONS: PerformanceOperation[] = [
  'pdf_text_extraction',
  'ocr_processing',
  'document_classification',
  'structured_field_extraction',
  'embedding_generation',
  'rag_retrieval',
  'verification_processing',
  'qa_response',
  'total_document_processing',
  'total_supplier_packet_processing',
];

const reviewer: AuthUser = {
  id: 'eval-reviewer',
  name: 'Evaluation Reviewer',
  email: 'reviewer.eval@example.test',
  role: UserRole.REVIEWER,
};

export interface RunPerformanceEvaluationOptions {
  datasetRoot: string;
  ragEvalRoot: string;
  ocrEnabled?: boolean;
  verifyHashes?: boolean;
  timeoutMs?: number;
  llmService?: LlmService | null;
  embeddingProvider?: EmbeddingProvider;
}

interface ParsedDocumentState {
  scenarioId: string;
  documentId: string;
  filename: string;
  mimeType: string;
  selectedDocumentType: string;
  parsed: Awaited<ReturnType<typeof parseDocumentBuffer>> | null;
  classification: ReturnType<typeof identifyDocumentType> | null;
  fields: ReturnType<typeof extractFieldsFromPages>;
  chunks: SupplierContextChunk[];
}

export async function runPerformanceEvaluation(
  options: RunPerformanceEvaluationOptions,
): Promise<PerformanceEvaluationResult> {
  const verifyHashes = options.verifyHashes !== false;
  const ocrEnabled = options.ocrEnabled ?? true;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const loaded = await loadPerformanceDataset({
    datasetRoot: options.datasetRoot,
    ragEvalRoot: options.ragEvalRoot,
    verifyHashes,
  });

  const usageCollector = new UsageCollector();
  const embeddingProvider = new InstrumentedEmbeddingProvider(
    options.embeddingProvider ?? createEvaluationEmbeddingProvider(),
    usageCollector,
  );
  const llmService = options.llmService
    ? instrumentLlmService(options.llmService, usageCollector)
    : null;
  const vectorStore = new InMemoryVectorStore();
  await vectorStore.ensureCollection();
  await indexGuidanceSources(loaded.guidance.sources, embeddingProvider, vectorStore);

  const retrievalService = new SemanticRetrievalService({
    embeddingProvider,
    vectorStore,
    defaultTopK: 5,
    defaultMinSimilarity: 0.15,
  });

  const samples: OperationSample[] = [];
  const failures: FailureRecord[] = [];
  const ocrWarmedUp = ocrEnabled ? await warmUpOcr(timeoutMs) : false;

  const packetStates = new Map<string, ParsedDocumentState[]>();
  const supplierIdByScenario = new Map(
    loaded.questions.questions
      .filter((question) => question.scenarioId && question.supplierId)
      .map((question) => [question.scenarioId as string, question.supplierId as string]),
  );

  for (const scenario of loaded.dataset.scenarios) {
    const documents: ParsedDocumentState[] = [];
    for (const document of scenario.documents) {
      documents.push(
        await measureDocument({
          scenarioId: scenario.scenarioId,
          document,
          ocrEnabled,
          timeoutMs,
          samples,
          failures,
        }),
      );
    }
    packetStates.set(scenario.scenarioId, documents);

    await measurePacketEmbeddings({
      scenarioId: scenario.scenarioId,
      supplierId: supplierIdByScenario.get(scenario.scenarioId) ?? scenario.scenarioId,
      documents,
      embeddingProvider,
      vectorStore,
      workspaceId: loaded.questions.workspaceId,
      usageCollector,
      timeoutMs,
      samples,
      failures,
    });

    await measureVerification({
      scenario,
      documents,
      referenceDate: loaded.dataset.referenceDate,
      retrievalService,
      llmService,
      workspaceId: loaded.questions.workspaceId,
      usageCollector,
      timeoutMs,
      samples,
      failures,
    });

    recordPacketTotal(samples, scenario.scenarioId, embeddingProvider.locale);
  }

  const qaQuestions = loaded.questions.questions.filter((question) => question.supplierId);
  for (const question of qaQuestions) {
    await measureRetrievalAndQa({
      question,
      packetStates,
      retrievalService,
      llmService,
      workspaceId: loaded.questions.workspaceId,
      usageCollector,
      timeoutMs,
      samples,
      failures,
    });
  }

  const latency = Object.fromEntries(
    OPERATIONS.map((operation) => [
      operation,
      summarizeLatency(samples.filter((sample) => sample.operation === operation)),
    ]),
  ) as PerformanceEvaluationResult['latency'];

  const usageSamples = samples.filter(
    (sample) =>
      sample.operation === 'embedding_generation' ||
      sample.operation === 'verification_processing' ||
      sample.operation === 'qa_response',
  );
  const providerReportedCost = summarizeProviderCost(usageSamples);
  const documentCount = loaded.dataset.scenarios.reduce(
    (total, scenario) => total + scenario.documents.length,
    0,
  );
  const packets = summarizePacketCosts(
    loaded.dataset.scenarios.map((scenario) => scenario.scenarioId),
    usageSamples,
    qaQuestions,
  );
  const qaCost = summarizeProviderCost(
    usageSamples.filter((sample) => sample.operation === 'qa_response'),
  );
  const documentCost = summarizeProviderCost(
    usageSamples.filter((sample) => sample.operation === 'embedding_generation'),
  );

  return {
    metadata: {
      generatedAt: new Date().toISOString(),
      datasetRoot: loaded.dataset.datasetRoot,
      datasetVersion: loaded.dataset.datasetVersion,
      seed: loaded.dataset.seed,
      referenceDate: loaded.dataset.referenceDate,
      hashVerification: verifyHashes ? 'passed' : 'skipped',
      documentCount,
      scenarioCount: loaded.dataset.scenarios.length,
      qaQueryCount: qaQuestions.length,
      ocrEnabled,
      ocrWarmedUp,
      llmProvider: llmService ? llmService.providerName : 'disabled',
      embeddingProvider: embeddingProvider.name,
      vectorStore: 'in_memory',
      timeoutMs,
      p95MinimumSampleSize: P95_MINIMUM_SAMPLE_SIZE,
      disclaimer:
        'Durations are live measurements from the synthetic dataset. Cost is recorded only when a provider response includes an explicit cost field. Catalogue prices are never applied.',
    },
    latency,
    usage: {
      tokens: summarizeTokens(usageSamples),
      providerReportedCost,
      costPerDocument: divideCost(documentCost, documentCount, 'Cost per document'),
      costPerSupplierPacket: divideCost(
        providerReportedCost,
        loaded.dataset.scenarios.length,
        'Cost per supplier packet',
      ),
      costPerQaRequest: divideCost(qaCost, qaQuestions.length, 'Cost per Q&A request'),
    },
    packets,
    samples,
    failures,
    definitions: PERFORMANCE_METRIC_DEFINITIONS,
  };
}

function createEvaluationEmbeddingProvider(): EmbeddingProvider {
  const dimensions = Number(process.env.EMBEDDING_DIMENSIONS ?? 256);
  if (
    process.env.EMBEDDING_PROVIDER === 'openai_compatible' &&
    process.env.EMBEDDING_API_KEY?.trim()
  ) {
    return new OpenAiCompatibleEmbeddingProvider({
      apiKey: process.env.EMBEDDING_API_KEY.trim(),
      baseUrl: process.env.EMBEDDING_BASE_URL ?? 'https://api.openai.com/v1',
      model: process.env.EMBEDDING_MODEL ?? 'text-embedding-3-small',
      dimensions,
    });
  }
  return new LocalDeterministicEmbeddingProvider(dimensions);
}

async function warmUpOcr(timeoutMs: number): Promise<boolean> {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  try {
    await withTimeout(defaultOcrProvider.recognize(png), timeoutMs, 'OCR warmup');
    return true;
  } catch {
    return false;
  }
}

async function measureDocument(input: {
  scenarioId: string;
  document: {
    documentId: string;
    filename: string;
    absoluteInputPath: string;
    mimeType: string;
    selectedDocumentType: string;
  };
  ocrEnabled: boolean;
  timeoutMs: number;
  samples: OperationSample[];
  failures: FailureRecord[];
}): Promise<ParsedDocumentState> {
  const buffer = await fs.readFile(input.document.absoluteInputPath);
  const state: ParsedDocumentState = {
    scenarioId: input.scenarioId,
    documentId: input.document.documentId,
    filename: input.document.filename,
    mimeType: input.document.mimeType,
    selectedDocumentType: input.document.selectedDocumentType,
    parsed: null,
    classification: null,
    fields: [],
    chunks: [],
  };

  let pdfTextExtractionMs: number | null = null;
  let ocrMs = 0;
  let ocrUsed = false;
  const totalStartedAt = performance.now();

  try {
    const parsed = await withTimeout(
      parseDocumentBuffer(buffer, input.document.mimeType, {
        ocrEnabled: input.ocrEnabled,
        timing: {
          recordPdfTextExtraction: (durationMs) => {
            pdfTextExtractionMs = durationMs;
          },
          recordOcr: (durationMs) => {
            ocrUsed = true;
            ocrMs += durationMs;
          },
        },
      }),
      input.timeoutMs,
      `Parse ${input.document.documentId}`,
    );
    state.parsed = parsed;

    if (input.document.mimeType === 'application/pdf') {
      pushSample(input.samples, {
        operation: 'pdf_text_extraction',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: input.document.documentId,
        mimeType: input.document.mimeType,
        status: 'ok',
        durationMs: pdfTextExtractionMs ?? 0,
        locale: 'local',
      });
    } else {
      pushSample(input.samples, {
        operation: 'pdf_text_extraction',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: input.document.documentId,
        mimeType: input.document.mimeType,
        status: 'skipped',
        durationMs: null,
        locale: 'local',
      });
    }

    if (ocrUsed) {
      pushSample(input.samples, {
        operation: 'ocr_processing',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: input.document.documentId,
        mimeType: input.document.mimeType,
        status: 'ok',
        durationMs: ocrMs,
        locale: 'local',
      });
    } else {
      pushSample(input.samples, {
        operation: 'ocr_processing',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: input.document.documentId,
        mimeType: input.document.mimeType,
        status: 'skipped',
        durationMs: null,
        locale: 'local',
      });
    }

    const classificationStartedAt = performance.now();
    const classification = identifyDocumentType(parsed.normalizedText);
    const classificationMs = elapsedMs(classificationStartedAt);
    state.classification = classification;
    pushSample(input.samples, {
      operation: 'document_classification',
      scope: 'document',
      scenarioId: input.scenarioId,
      documentId: input.document.documentId,
      mimeType: input.document.mimeType,
      status: 'ok',
      durationMs: classificationMs,
      locale: 'local',
    });

    const extractionStartedAt = performance.now();
    const fields = extractFieldsFromPages(parsed.pages, classification.detectedType);
    const extractionMs = elapsedMs(extractionStartedAt);
    state.fields = fields;
    pushSample(input.samples, {
      operation: 'structured_field_extraction',
      scope: 'document',
      scenarioId: input.scenarioId,
      documentId: input.document.documentId,
      mimeType: input.document.mimeType,
      status: 'ok',
      durationMs: extractionMs,
      locale: 'local',
    });

    state.chunks = chunkPages(
      parsed.pages.map((page) => ({ pageNumber: page.pageNumber, text: page.normalizedText })),
    ).map((chunk) => ({
      documentId: input.document.documentId,
      page: chunk.pageNumber,
      sourceTitle: input.document.filename,
      text: chunk.content,
    }));

    pushSample(input.samples, {
      operation: 'total_document_processing',
      scope: 'document',
      scenarioId: input.scenarioId,
      documentId: input.document.documentId,
      mimeType: input.document.mimeType,
      status: 'ok',
      durationMs: elapsedMs(totalStartedAt),
      locale: 'local',
    });
  } catch (error) {
    recordFailure(input.failures, error, {
      operation: 'total_document_processing',
      scenarioId: input.scenarioId,
      documentId: input.document.documentId,
      queryId: null,
    });
    pushSample(input.samples, {
      operation: 'total_document_processing',
      scope: 'document',
      scenarioId: input.scenarioId,
      documentId: input.document.documentId,
      mimeType: input.document.mimeType,
      status: classifyFailure(error).status,
      durationMs: elapsedMs(totalStartedAt),
      locale: 'local',
      error: classifyFailure(error).message,
    });
  }

  return state;
}

async function measurePacketEmbeddings(input: {
  scenarioId: string;
  supplierId: string;
  documents: ParsedDocumentState[];
  embeddingProvider: InstrumentedEmbeddingProvider;
  vectorStore: InMemoryVectorStore;
  workspaceId: string;
  usageCollector: UsageCollector;
  timeoutMs: number;
  samples: OperationSample[];
  failures: FailureRecord[];
}): Promise<void> {
  for (const document of input.documents) {
    if (document.chunks.length === 0) {
      pushSample(input.samples, {
        operation: 'embedding_generation',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: document.documentId,
        mimeType: document.mimeType,
        status: 'skipped',
        durationMs: null,
        locale: input.embeddingProvider.locale,
      });
      continue;
    }

    input.usageCollector.reset();
    const startedAt = performance.now();
    try {
      const vectors = await withTimeout(
        input.embeddingProvider.embed(document.chunks.map((chunk) => chunk.text)),
        input.timeoutMs,
        `Embed ${document.documentId}`,
      );
      const usage = input.usageCollector.snapshot();
      await input.vectorStore.upsertPoints(
        document.chunks.map((chunk, index) => ({
          id: `${input.scenarioId}-${document.documentId}-${index}`,
          vector: vectors[index],
          payload: {
            workspaceId: input.workspaceId,
            supplierId: input.supplierId,
            sourceId: document.documentId,
            sourceTitle: document.filename,
            sourceVersion: '1.0',
            effectiveDate: '2026-12-19T00:00:00.000Z',
            documentType: document.selectedDocumentType,
            pageNumber: chunk.page ?? 1,
            checklistItemId: null,
            chunkIndex: index,
            content: chunk.text,
            isApproved: true,
            isActive: true,
          },
        })),
      );
      const durationMs = elapsedMs(startedAt);
      pushSample(input.samples, {
        operation: 'embedding_generation',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: document.documentId,
        mimeType: document.mimeType,
        status: 'ok',
        durationMs,
        locale: input.embeddingProvider.locale,
        localDurationMs: input.embeddingProvider.locale === 'local' ? durationMs : 0,
        externalDurationMs: usage.externalDurationMs,
        embeddingTokens: usage.embeddingTokens,
        providerCost: usage.providerCost,
      });
    } catch (error) {
      recordFailure(input.failures, error, {
        operation: 'embedding_generation',
        scenarioId: input.scenarioId,
        documentId: document.documentId,
        queryId: null,
      });
      pushSample(input.samples, {
        operation: 'embedding_generation',
        scope: 'document',
        scenarioId: input.scenarioId,
        documentId: document.documentId,
        mimeType: document.mimeType,
        status: classifyFailure(error).status,
        durationMs: elapsedMs(startedAt),
        locale: input.embeddingProvider.locale,
        error: classifyFailure(error).message,
      });
    }
  }
}

function recordPacketTotal(
  samples: OperationSample[],
  scenarioId: string,
  embeddingLocale: ProcessingLocale,
): void {
  const packetSamples = samples.filter(
    (sample) =>
      sample.scenarioId === scenarioId &&
      (sample.operation === 'total_document_processing' ||
        sample.operation === 'embedding_generation' ||
        sample.operation === 'verification_processing'),
  );
  const failed = packetSamples.some(
    (sample) => sample.status === 'failed' || sample.status === 'timeout',
  );
  pushSample(samples, {
    operation: 'total_supplier_packet_processing',
    scope: 'packet',
    scenarioId,
    documentId: null,
    mimeType: null,
    status: failed ? 'failed' : 'ok',
    durationMs: sumDurations(packetSamples.filter((sample) => sample.status === 'ok')),
    locale: embeddingLocale,
    localDurationMs: packetSamples.reduce(
      (total, sample) => total + (sample.localDurationMs ?? 0),
      0,
    ),
    externalDurationMs: packetSamples.reduce(
      (total, sample) => total + (sample.externalDurationMs ?? 0),
      0,
    ),
  });
}

async function measureVerification(input: {
  scenario: Awaited<ReturnType<typeof loadPerformanceDataset>>['dataset']['scenarios'][number];
  documents: ParsedDocumentState[];
  referenceDate: string;
  retrievalService: SemanticRetrievalService;
  llmService: LlmService | null;
  workspaceId: string;
  usageCollector: UsageCollector;
  timeoutMs: number;
  samples: OperationSample[];
  failures: FailureRecord[];
}): Promise<void> {
  input.usageCollector.reset();
  const startedAt = performance.now();
  try {
    await withTimeout(
      buildSupplierVerificationReport(
        {
          supplierId: input.scenario.scenarioId,
          workspaceId: input.workspaceId,
          profile: input.scenario.profile,
          requiredDocumentTypeCodes: input.scenario.requiredDocumentTypes,
          activeDocuments: input.documents
            .filter((document) => document.classification)
            .map((document) => ({
              id: document.documentId,
              originalFilename: document.filename,
              selectedDocumentTypeCode: document.selectedDocumentType,
              detectedDocumentType: document.classification!.detectedType,
              extractionCompleted: true,
              fields: document.fields.map((field) => ({
                fieldKey: field.fieldKey,
                status: field.status,
                value: field.value,
                normalizedValue: field.normalizedValue,
                pageNumber: field.pageNumber,
                evidenceExcerpt: field.evidenceExcerpt,
                ambiguityReason: field.ambiguityReason,
              })),
            })),
          checklistItems: input.scenario.expectedChecklistReferences.map((item) => ({
            id: item.checklistItemId,
            title: item.title,
            criteria: item.explanation,
            documentTypeCode: item.documentTypeCode,
          })),
          referenceDate: new Date(`${input.referenceDate}T00:00:00.000Z`),
        },
        {
          retrievalService: input.retrievalService,
          llmService: input.llmService,
        },
      ),
      input.timeoutMs,
      `Verify ${input.scenario.scenarioId}`,
    );
    const durationMs = elapsedMs(startedAt);
    const usage = input.usageCollector.snapshot();
    const locale: ProcessingLocale = usage.externalDurationMs > 0 ? 'external' : 'local';
    pushSample(input.samples, {
      operation: 'verification_processing',
      scope: 'packet',
      scenarioId: input.scenario.scenarioId,
      documentId: null,
      mimeType: null,
      status: 'ok',
      durationMs,
      locale,
      localDurationMs: Math.max(0, durationMs - usage.externalDurationMs),
      externalDurationMs: usage.externalDurationMs,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      embeddingTokens: usage.embeddingTokens,
      providerCost: usage.providerCost,
    });
  } catch (error) {
    recordFailure(input.failures, error, {
      operation: 'verification_processing',
      scenarioId: input.scenario.scenarioId,
      documentId: null,
      queryId: null,
    });
    pushSample(input.samples, {
      operation: 'verification_processing',
      scope: 'packet',
      scenarioId: input.scenario.scenarioId,
      documentId: null,
      mimeType: null,
      status: classifyFailure(error).status,
      durationMs: elapsedMs(startedAt),
      locale: input.llmService ? 'external' : 'local',
      error: classifyFailure(error).message,
    });
  }
}

async function measureRetrievalAndQa(input: {
  question: RagQuestionLabel;
  packetStates: Map<string, ParsedDocumentState[]>;
  retrievalService: SemanticRetrievalService;
  llmService: LlmService | null;
  workspaceId: string;
  usageCollector: UsageCollector;
  timeoutMs: number;
  samples: OperationSample[];
  failures: FailureRecord[];
}): Promise<void> {
  const supplierId = input.question.supplierId;
  const scenarioId = input.question.scenarioId;
  const packet = scenarioId ? (input.packetStates.get(scenarioId) ?? []) : [];
  const supplierChunks = packet.flatMap((document) => document.chunks);

  input.usageCollector.reset();
  const retrievalStartedAt = performance.now();
  try {
    await withTimeout(
      input.retrievalService.retrieve({
        query: input.question.question,
        workspaceId: input.workspaceId,
        supplierId: supplierId ?? undefined,
        topK: 5,
        minSimilarity: 0.15,
      }),
      input.timeoutMs,
      `Retrieve ${input.question.id}`,
    );
    const retrievalUsage = input.usageCollector.snapshot();
    const retrievalDurationMs = elapsedMs(retrievalStartedAt);
    pushSample(input.samples, {
      operation: 'rag_retrieval',
      scope: 'retrieval',
      scenarioId,
      documentId: null,
      queryId: input.question.id,
      mimeType: null,
      status: 'ok',
      durationMs: retrievalDurationMs,
      locale: retrievalUsage.externalDurationMs > 0 ? 'external' : 'local',
      localDurationMs: Math.max(0, retrievalDurationMs - retrievalUsage.externalDurationMs),
      externalDurationMs: retrievalUsage.externalDurationMs,
      embeddingTokens: retrievalUsage.embeddingTokens,
      providerCost: retrievalUsage.providerCost,
    });
  } catch (error) {
    recordFailure(input.failures, error, {
      operation: 'rag_retrieval',
      scenarioId,
      documentId: null,
      queryId: input.question.id,
    });
    pushSample(input.samples, {
      operation: 'rag_retrieval',
      scope: 'retrieval',
      scenarioId,
      documentId: null,
      queryId: input.question.id,
      mimeType: null,
      status: classifyFailure(error).status,
      durationMs: elapsedMs(retrievalStartedAt),
      locale: 'local',
      error: classifyFailure(error).message,
    });
  }

  if (!supplierId) {
    return;
  }

  input.usageCollector.reset();
  const qaStartedAt = performance.now();
  try {
    await withTimeout(
      answerSupplierQuestion(
        reviewer,
        {
          supplierId,
          workspaceId: input.workspaceId,
          question: input.question.question,
          supplierChunks,
        },
        {
          retrievalService: input.retrievalService,
          llmService: input.llmService,
        },
      ),
      input.timeoutMs,
      `Q&A ${input.question.id}`,
    );
    const durationMs = elapsedMs(qaStartedAt);
    const usage = input.usageCollector.snapshot();
    pushSample(input.samples, {
      operation: 'qa_response',
      scope: 'query',
      scenarioId,
      documentId: null,
      queryId: input.question.id,
      mimeType: null,
      status: 'ok',
      durationMs,
      locale: usage.externalDurationMs > 0 ? 'external' : 'local',
      localDurationMs: Math.max(0, durationMs - usage.externalDurationMs),
      externalDurationMs: usage.externalDurationMs,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      embeddingTokens: usage.embeddingTokens,
      providerCost: usage.providerCost,
    });
  } catch (error) {
    recordFailure(input.failures, error, {
      operation: 'qa_response',
      scenarioId,
      documentId: null,
      queryId: input.question.id,
    });
    pushSample(input.samples, {
      operation: 'qa_response',
      scope: 'query',
      scenarioId,
      documentId: null,
      queryId: input.question.id,
      mimeType: null,
      status: classifyFailure(error).status,
      durationMs: elapsedMs(qaStartedAt),
      locale: input.llmService ? 'external' : 'local',
      error: classifyFailure(error).message,
    });
  }
}

function summarizePacketCosts(
  scenarioIds: string[],
  samples: OperationSample[],
  questions: RagQuestionLabel[],
): PacketCostSummary[] {
  return scenarioIds.map((scenarioId) => {
    const packetSamples = samples.filter((sample) => sample.scenarioId === scenarioId);
    const cost = summarizeProviderCost(packetSamples);
    const documentCount = new Set(
      packetSamples
        .map((sample) => sample.documentId)
        .filter((value): value is string => Boolean(value)),
    ).size;
    const qaRequestCount = questions.filter(
      (question) => question.scenarioId === scenarioId,
    ).length;
    return {
      scenarioId,
      documentCount,
      qaRequestCount,
      costPerPacket: cost,
      costPerDocument: divideCost(cost, documentCount, 'Cost per document'),
      costPerQaRequest: divideCost(cost, qaRequestCount, 'Cost per Q&A request'),
    };
  });
}

function pushSample(
  samples: OperationSample[],
  input: {
    operation: PerformanceOperation;
    scope: OperationSample['scope'];
    scenarioId: string | null;
    documentId: string | null;
    queryId?: string | null;
    mimeType: string | null;
    status: OperationSample['status'];
    durationMs: number | null;
    locale: ProcessingLocale;
    localDurationMs?: number | null;
    externalDurationMs?: number | null;
    error?: string | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    embeddingTokens?: number | null;
    providerCost?: number | null;
  },
): void {
  const durationMs = input.durationMs;
  samples.push({
    operation: input.operation,
    scope: input.scope,
    scenarioId: input.scenarioId,
    documentId: input.documentId,
    queryId: input.queryId ?? null,
    mimeType: input.mimeType,
    status: input.status,
    durationMs,
    localDurationMs:
      input.localDurationMs ??
      (input.locale === 'local' ? durationMs : durationMs == null ? null : 0),
    externalDurationMs:
      input.externalDurationMs ??
      (input.locale === 'external' ? durationMs : durationMs == null ? null : 0),
    locale: input.locale,
    error: input.error ? sanitizePerformanceText(input.error) : null,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    embeddingTokens: input.embeddingTokens ?? null,
    providerCost: input.providerCost ?? null,
  });
}

function recordFailure(
  failures: FailureRecord[],
  error: unknown,
  ids: {
    operation: PerformanceOperation;
    scenarioId: string | null;
    documentId: string | null;
    queryId: string | null;
  },
): void {
  const classified = classifyFailure(error);
  failures.push({
    ...ids,
    status: classified.status,
    error: classified.message,
  });
}

function sumDurations(samples: OperationSample[]): number {
  return samples.reduce((total, sample) => total + (sample.durationMs ?? 0), 0);
}
