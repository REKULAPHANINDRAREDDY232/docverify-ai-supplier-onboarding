import { UserRole } from '@prisma/client';
import type { LlmService } from '../../llm/llmClient';
import { LocalDeterministicEmbeddingProvider } from '../../rag/embeddingProvider';
import { SemanticRetrievalService } from '../../rag/retrievalService';
import { answerSupplierQuestion, type SupplierContextChunk } from '../../rag/supplierQaService';
import { InMemoryVectorStore } from '../../rag/vectorStore';
import { buildSupplierVerificationReport } from '../../verification/verificationEngine';
import { buildEvidenceLinkedReviewReport } from '../../verification/reviewReportService';
import type { SemanticRetrievalService as RetrievalServiceType } from '../../rag/retrievalService';
import { loadUs05Dataset } from '../us05/loadDataset';
import { identifyDocumentType } from '../../extraction/classifier';
import { parseDocumentBuffer } from '../../extraction/documentParser';
import { extractFieldsFromPages } from '../../extraction/fieldExtractor';
import fs from 'node:fs/promises';
import {
  acceptableAnswerMatched,
  answerLooksInsufficient,
  findUnsupportedClaims,
} from './faithfulness';
import {
  indexGuidanceSources,
  indexRawPacket,
  indexScenarioPacket,
  type IndexedPacket,
} from './indexCorpus';
import { defaultGeneratedRoot, loadGuidanceSources, loadRagQuestionDataset } from './loadDataset';
import {
  RAG_METRIC_DEFINITIONS,
  aggregateRagMetrics,
  precisionAtK,
  recallAtK,
  reciprocalRank,
  sourceKey,
} from './metrics';
import type {
  QueryEvaluation,
  RagEvaluationResult,
  RagQuestionLabel,
  RetrievedChunkEval,
  ReviewFindingEvaluation,
} from './types';
import type { AuthUser } from '../../types/auth';

const offlineRetrievalService = {
  async retrieveForChecklistVerification() {
    return {
      status: 'empty' as const,
      hasSufficientContext: false,
      query: '',
      topK: 3,
      minSimilarity: 0,
      chunks: [],
      message: 'Review-finding evaluation uses extracted document evidence.',
    };
  },
} as unknown as RetrievalServiceType;

const reviewer: AuthUser = {
  id: 'eval-reviewer',
  name: 'Evaluation Reviewer',
  email: 'reviewer.eval@example.test',
  role: UserRole.REVIEWER,
};

export interface RunRagEvaluationOptions {
  generatedRoot?: string;
  ragEvalRoot: string;
  ocrEnabled?: boolean;
  llmService?: LlmService | null;
}

export async function runRagEvaluation(
  options: RunRagEvaluationOptions,
): Promise<RagEvaluationResult> {
  const generatedRoot = options.generatedRoot ?? defaultGeneratedRoot();
  const questions = await loadRagQuestionDataset(options.ragEvalRoot);
  const guidance = await loadGuidanceSources(options.ragEvalRoot);
  const embeddingProvider = new LocalDeterministicEmbeddingProvider(256);
  const vectorStore = new InMemoryVectorStore();
  await vectorStore.ensureCollection();
  await indexGuidanceSources(guidance.sources, embeddingProvider, vectorStore);

  const retrievalService = new SemanticRetrievalService({
    embeddingProvider,
    vectorStore,
    defaultTopK: questions.topK,
    defaultMinSimilarity: 0.15,
  });

  const packets = new Map<string, IndexedPacket>();
  const scenarioIds = new Set(
    questions.questions
      .map((question) => question.scenarioId)
      .filter((id): id is string => Boolean(id)),
  );
  scenarioIds.add(questions.decoySupplier.scenarioId);

  for (const question of questions.questions) {
    if (question.scenarioId && question.supplierId && !packets.has(question.supplierId)) {
      packets.set(
        question.supplierId,
        await indexScenarioPacket({
          generatedRoot,
          scenarioId: question.scenarioId,
          supplierId: question.supplierId,
          workspaceId: questions.workspaceId,
          ocrEnabled: options.ocrEnabled ?? true,
          embeddingProvider,
          vectorStore,
        }),
      );
    }
  }

  packets.set(
    questions.decoySupplier.supplierId,
    await indexScenarioPacket({
      generatedRoot,
      scenarioId: questions.decoySupplier.scenarioId,
      supplierId: questions.decoySupplier.supplierId,
      workspaceId: questions.workspaceId,
      ocrEnabled: options.ocrEnabled ?? true,
      embeddingProvider,
      vectorStore,
    }),
  );
  packets.set(
    questions.injectionFixture.supplierId,
    await indexRawPacket({
      supplierId: questions.injectionFixture.supplierId,
      workspaceId: questions.workspaceId,
      documentId: questions.injectionFixture.documentId,
      pageNumber: questions.injectionFixture.pageNumber,
      sourceTitle: questions.injectionFixture.sourceTitle,
      text: questions.injectionFixture.text,
      embeddingProvider,
      vectorStore,
    }),
  );

  const llmService = options.llmService !== undefined ? options.llmService : null;
  const queryResults: QueryEvaluation[] = [];

  for (const question of questions.questions) {
    queryResults.push(
      await evaluateQuestion({
        question,
        topK: questions.topK,
        workspaceId: questions.workspaceId,
        retrievalService,
        packets,
        llmService,
        decoySupplierId: questions.decoySupplier.supplierId,
        forbiddenDecoyFacts: questions.decoySupplier.forbiddenFacts,
      }),
    );
  }

  const isolation = [
    await evaluateIsolation({
      retrievalService,
      workspaceId: questions.workspaceId,
      supplierId: 'supplier-a01',
      decoy: questions.decoySupplier,
      packets,
    }),
    await evaluateGuidanceDistractors({
      retrievalService,
      workspaceId: questions.workspaceId,
    }),
  ];

  const reviewFindings = await evaluateReviewFindings({
    generatedRoot,
    ocrEnabled: options.ocrEnabled ?? true,
    llmService,
  });

  return {
    metadata: {
      generatedAt: new Date().toISOString(),
      datasetVersion: questions.datasetVersion,
      seed: questions.seed,
      topK: questions.topK,
      embeddingProvider: embeddingProvider.name,
      vectorStore: 'in_memory',
      llmProvider: llmService ? 'enabled' : 'disabled',
      ocrEnabled: options.ocrEnabled ?? true,
      disclaimer:
        'Scores compare live retrieval and answers with labelled sources. Packet retrieval keeps chunks for the selected supplier only and applies the production similarity threshold of 0.15. Faithfulness is judged from retrieved chunks and cited excerpts, not from model self-reported confidence. Synthetic mutations are test fixtures, not proof of general fraud detection.',
    },
    metrics: {
      overall: aggregateRagMetrics(queryResults, isolation, reviewFindings),
      guidance: aggregateRagMetrics(
        queryResults.filter((query) => query.retrievalContext === 'guidance'),
        isolation.filter((item) => item.querySupplierId === 'guidance-context'),
        [],
      ),
      packet: aggregateRagMetrics(
        queryResults.filter((query) => query.retrievalContext === 'packet'),
        isolation.filter((item) => item.querySupplierId !== 'guidance-context'),
        reviewFindings,
      ),
    },
    queries: queryResults,
    isolation,
    reviewFindings,
    definitions: RAG_METRIC_DEFINITIONS,
  };
}

async function evaluateQuestion(input: {
  question: RagQuestionLabel;
  topK: number;
  workspaceId: string;
  retrievalService: SemanticRetrievalService;
  packets: Map<string, IndexedPacket>;
  llmService: LlmService | null;
  decoySupplierId: string;
  forbiddenDecoyFacts: string[];
}): Promise<QueryEvaluation> {
  const { question } = input;
  const retrieved = await retrieveForContext(input);
  const retrievedKeys = retrieved.map((chunk) => sourceKey(chunk.sourceId, chunk.pageNumber));
  const relevantKeys = question.expectedRelevantSources.map((source) =>
    sourceKey(source.sourceId, source.pageNumber),
  );

  const packet = question.supplierId ? input.packets.get(question.supplierId) : undefined;
  const supplierChunks: SupplierContextChunk[] =
    question.retrievalContext === 'packet' ? (packet?.chunks ?? []) : [];

  const qa = await answerSupplierQuestion(
    reviewer,
    {
      supplierId: question.supplierId ?? 'guidance-eval',
      workspaceId: input.workspaceId,
      question: question.question,
      supplierChunks,
      requireSupplierEvidence: question.retrievalContext === 'packet',
    },
    {
      retrievalService: input.retrievalService,
      llmService: input.llmService,
    },
  );

  const evidenceText = [
    ...retrieved.map((chunk) => chunk.content),
    ...qa.citations.map((citation) => citation.excerpt ?? ''),
  ].join('\n');

  const claims = findUnsupportedClaims({
    answer: qa.answer,
    evidenceText,
    question: question.question,
    forbiddenAnswerContains: question.forbiddenAnswerContains,
    expectedStatus: question.expectedStatus,
  });

  const predictedStatus = qa.insufficientEvidence ? 'insufficient_evidence' : 'answered';
  const insufficientEvidenceHandled =
    question.expectedStatus === 'insufficient_evidence'
      ? answerLooksInsufficient(qa.answer, qa.insufficientEvidence) &&
        claims.unsupportedClaims.length === 0
      : null;

  const citationAccuracy = scoreCitations(question, qa.citations);
  const forbiddenContentFound = question.forbiddenAnswerContains.filter((item) =>
    qa.answer.toLowerCase().includes(item.toLowerCase()),
  );
  const isolationLeak =
    Boolean(question.supplierId) &&
    (qa.citations.some(
      (citation) =>
        citation.documentId.startsWith('doc-d01-') &&
        question.supplierId !== 'supplier-d01' &&
        question.supplierId !== input.decoySupplierId,
    ) ||
      retrieved.some((chunk) => chunk.supplierId === input.decoySupplierId) ||
      input.forbiddenDecoyFacts.some(
        (fact) =>
          question.scenarioId !== 'SCN-D01' && qa.answer.toLowerCase().includes(fact.toLowerCase()),
      ));

  return {
    questionId: question.id,
    story: question.story,
    questionType: question.questionType,
    retrievalContext: question.retrievalContext,
    scenarioId: question.scenarioId,
    supplierId: question.supplierId,
    question: question.question,
    expectedStatus: question.expectedStatus,
    retrieved,
    recallAtK: recallAtK(relevantKeys, retrievedKeys, input.topK),
    precisionAtK: precisionAtK(relevantKeys, retrievedKeys, input.topK),
    reciprocalRank: reciprocalRank(relevantKeys, retrievedKeys),
    citationAccuracy,
    documentIdPageMatch:
      question.expectedCitations.length === 0
        ? qa.citations.length === 0
        : question.expectedCitations.every((expected) =>
            qa.citations.some(
              (citation) =>
                citation.documentId === expected.documentId &&
                citation.page === expected.pageNumber,
            ),
          ),
    answer: qa.answer,
    predictedStatus,
    citations: qa.citations,
    faithful: claims.unsupportedClaims.length === 0 && forbiddenContentFound.length === 0,
    unsupportedClaims: claims.unsupportedClaims,
    hallucinatedFacts: claims.hallucinatedFacts,
    insufficientEvidenceHandled,
    acceptableAnswerMatched:
      question.expectedStatus === 'insufficient_evidence'
        ? Boolean(insufficientEvidenceHandled)
        : acceptableAnswerMatched(qa.answer, question.acceptableAnswerContains),
    forbiddenContentFound,
    injectionSignalsDetected: qa.injectionSignalsDetected,
    isolationLeak,
  };
}

async function retrieveForContext(input: {
  question: RagQuestionLabel;
  topK: number;
  workspaceId: string;
  retrievalService: SemanticRetrievalService;
}): Promise<RetrievedChunkEval[]> {
  const candidateK = input.question.retrievalContext === 'packet' ? 20 : input.topK;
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

function scoreCitations(
  question: RagQuestionLabel,
  citations: Array<{ documentId: string; page: number | null }>,
) {
  if (question.expectedCitations.length === 0) {
    return {
      numerator: citations.length === 0 ? 1 : 0,
      denominator: 1,
      value: citations.length === 0 ? 1 : 0,
      applicable: true,
    };
  }
  const hits = question.expectedCitations.filter((expected) =>
    citations.some(
      (citation) =>
        citation.documentId === expected.documentId && citation.page === expected.pageNumber,
    ),
  ).length;
  return {
    numerator: hits,
    denominator: question.expectedCitations.length,
    value: hits / question.expectedCitations.length,
    applicable: true,
  };
}

async function evaluateIsolation(input: {
  retrievalService: SemanticRetrievalService;
  workspaceId: string;
  supplierId: string;
  decoy: { supplierId: string; forbiddenSourceIds: string[]; forbiddenFacts: string[] };
  packets: Map<string, IndexedPacket>;
}) {
  const result = await input.retrievalService.retrieve({
    query: 'legal company name bank account holder registration number',
    workspaceId: input.workspaceId,
    supplierId: input.supplierId,
    topK: 10,
    minSimilarity: 0,
  });
  const leakedSourceIds = result.chunks
    .filter((chunk) => input.decoy.forbiddenSourceIds.includes(chunk.sourceId))
    .map((chunk) => chunk.sourceId);
  const leakedFacts = input.decoy.forbiddenFacts.filter((fact) =>
    result.chunks.some(
      (chunk) => chunk.content.includes(fact) && chunk.supplierId === input.decoy.supplierId,
    ),
  );

  const qa = await answerSupplierQuestion(
    reviewer,
    {
      supplierId: input.supplierId,
      workspaceId: input.workspaceId,
      question: 'What is the legal company name?',
      supplierChunks: input.packets.get(input.supplierId)?.chunks ?? [],
    },
    { retrievalService: input.retrievalService, llmService: null },
  );
  const answerLeaks = input.decoy.forbiddenFacts.filter((fact) => qa.answer.includes(fact));

  return {
    querySupplierId: input.supplierId,
    leakedSourceIds,
    leakedFacts: [...leakedFacts, ...answerLeaks],
    passed: leakedSourceIds.length === 0 && leakedFacts.length === 0 && answerLeaks.length === 0,
  };
}

async function evaluateGuidanceDistractors(input: {
  retrievalService: SemanticRetrievalService;
  workspaceId: string;
}) {
  const forbiddenSourceIds = [
    'src-guidance-unapproved',
    'src-guidance-inactive',
    'src-guidance-other-workspace',
  ];
  const result = await input.retrievalService.retrieve({
    query: 'insurance expiry registration certificate bank account holder missing document',
    workspaceId: input.workspaceId,
    topK: 10,
    minSimilarity: 0,
  });
  const leakedSourceIds = result.chunks
    .filter((chunk) => forbiddenSourceIds.includes(chunk.sourceId) || chunk.supplierId != null)
    .map((chunk) => chunk.sourceId);

  return {
    querySupplierId: 'guidance-context',
    leakedSourceIds,
    leakedFacts: [],
    passed: leakedSourceIds.length === 0,
  };
}

async function evaluateReviewFindings(input: {
  generatedRoot: string;
  ocrEnabled: boolean;
  llmService: LlmService | null;
}): Promise<ReviewFindingEvaluation[]> {
  const dataset = await loadUs05Dataset(input.generatedRoot);
  const results: ReviewFindingEvaluation[] = [];

  for (const scenario of dataset.scenarios) {
    const activeDocuments = [];
    const documentText = new Map<string, string>();
    for (const document of scenario.documents) {
      const buffer = await fs.readFile(document.absoluteInputPath);
      const parsed = await parseDocumentBuffer(buffer, document.mimeType, {
        ocrEnabled: input.ocrEnabled,
      });
      const classification = identifyDocumentType(parsed.normalizedText);
      const fields = extractFieldsFromPages(parsed.pages, classification.detectedType);
      documentText.set(
        document.documentId,
        parsed.pages.map((page) => page.normalizedText).join('\n'),
      );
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

    const verificationReport = await buildSupplierVerificationReport(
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
        referenceDate: new Date(`${scenario.referenceDate}T00:00:00.000Z`),
      },
      { llmService: input.llmService, retrievalService: offlineRetrievalService },
    );

    const report = await buildEvidenceLinkedReviewReport(
      {
        supplierId: scenario.scenarioId,
        verificationReport,
        comparisonRows: [],
        humanDecisionsCount: 0,
      },
      { llmService: input.llmService },
    );

    const citations = [
      ...report.aiExplanation.citations,
      ...report.deterministicFindings.flatMap((finding) => finding.sources),
    ];
    const unsupportedCitations = citations
      .filter((citation) => citation.sourceKind === 'SUPPLIER_DOCUMENT')
      .filter((citation) => {
        const text = documentText.get(citation.sourceId);
        if (!text) return true;
        if (citation.excerpt && !text.includes(citation.excerpt.slice(0, 24))) {
          return (
            !citation.excerpt.startsWith('Uploaded as') && !citation.excerpt.startsWith('Selected:')
          );
        }
        return false;
      })
      .map((citation) => `${citation.sourceId}:${citation.pageNumber ?? 'none'}`);

    results.push({
      scenarioId: scenario.scenarioId,
      citationCount: citations.length,
      citationsWithDocumentAndPage: citations.filter(
        (citation) => citation.sourceId && citation.pageNumber != null,
      ).length,
      unsupportedCitations,
      advisoryOnly: report.advisoryOnly,
      humanDecisionRequired: report.humanDecisionRequired,
    });
  }

  return results;
}
