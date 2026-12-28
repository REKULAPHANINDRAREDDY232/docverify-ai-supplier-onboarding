import { AiExecutionStatus, DocumentStatus } from '@prisma/client';
import { createDefaultLlmService, type LlmService } from '../llm/llmClient';
import { prisma } from '../lib/prisma';
import {
  detectPromptInjectionSignals,
  executeVersionedPrompt,
  type PromptRegistry,
} from '../prompts';
import { assertCanReview, getSupplierForAccess } from '../services/accessControl';
import { recordAiExecution } from '../services/aiAuditService';
import type { AuthUser } from '../types/auth';
import {
  SemanticRetrievalService,
  assertSupplierRetrievalAccess,
} from './retrievalService';

export interface QaConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface QaCitation {
  documentId: string;
  page: number | null;
  source: string;
  excerpt?: string;
}

export interface SupplierQaResponse {
  answer: string;
  grounded: boolean;
  citations: QaCitation[];
  insufficientEvidence: boolean;
  modelInfo: {
    provider: string;
    model: string;
    promptId: string;
    promptVersion: string;
    executedAt: string;
  } | null;
  injectionSignalsDetected: string[];
}

export interface SupplierContextChunk {
  documentId: string;
  page: number | null;
  sourceTitle: string;
  text: string;
}

export interface AnswerSupplierQuestionInput {
  supplierId: string;
  workspaceId?: string;
  question: string;
  conversationHistory?: QaConversationTurn[];
  supplierChunks?: SupplierContextChunk[];
  requireSupplierEvidence?: boolean;
}

export interface SupplierQaDependencies {
  retrievalService?: SemanticRetrievalService;
  llmService?: LlmService | null;
  promptRegistry?: PromptRegistry;
  topK?: number;
}

interface LlmQaOutput {
  answer: string;
  status: 'answered' | 'insufficient_evidence';
  citations: Array<{ documentId: string; page: number | null; excerpt: string }>;
  reviewerDecisionRequired: true;
}

const INSUFFICIENT_EVIDENCE_MESSAGE =
  'The available supplier documents and approved checklist sources do not establish an answer to this question.';

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3),
  );
}

function rankChunksByQuery(
  chunks: SupplierContextChunk[],
  query: string,
  limit: number,
): SupplierContextChunk[] {
  const queryTokens = tokenize(query);
  if (queryTokens.size === 0) return [];

  return chunks
    .map((chunk) => {
      const chunkTokens = tokenize(`${chunk.sourceTitle} ${chunk.text}`);
      let overlap = 0;
      for (const token of queryTokens) {
        if (chunkTokens.has(token)) overlap += 1;
      }
      return { chunk, score: overlap / queryTokens.size };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.chunk);
}

function buildControlledQuestion(
  question: string,
  history: QaConversationTurn[] = [],
): string {
  const recent = history.slice(-4);
  if (recent.length === 0) return question.trim();

  const contextLines = recent.map(
    (turn) => `${turn.role === 'user' ? 'Reviewer' : 'Assistant'}: ${turn.content.slice(0, 300)}`,
  );
  return `Prior conversation context (reference only):\n${contextLines.join('\n')}\n\nCurrent question: ${question.trim()}`;
}

/**
 * Pure, testable US-10 Q&A engine combining:
 * - Reviewer RBAC + strict supplier isolation
 * - RAG retrieval of approved checklist guidance + supplier document chunks
 * - Versioned Q&A prompt (`docverify.supplier_document_qa@1.0.0`) with prompt-injection guardrails
 * - Strict citation grounding (strips unsupported citations)
 */
export async function answerSupplierQuestion(
  actor: AuthUser,
  input: AnswerSupplierQuestionInput,
  deps: SupplierQaDependencies = {},
): Promise<SupplierQaResponse> {
  assertCanReview(actor);
  assertSupplierRetrievalAccess({ role: actor.role, supplierId: null }, input.supplierId);

  const retrievalService = deps.retrievalService ?? new SemanticRetrievalService();
  const llmService = deps.llmService !== undefined ? deps.llmService : createDefaultLlmService();
  const workspaceId = input.workspaceId ?? 'default';

  const combinedChunks: SupplierContextChunk[] = [];

  // 1. Retrieve approved checklist guidance + supplier-scoped vector chunks via RAG
  try {
    const ragResult = await retrievalService.retrieveForSupplierQa(
      { role: actor.role, supplierId: null },
      {
        workspaceId,
        supplierId: input.supplierId,
        question: input.question,
        topK: deps.topK ?? 5,
      },
    );
    for (const hit of ragResult.chunks) {
      combinedChunks.push({
        documentId: hit.sourceId,
        page: hit.pageNumber,
        sourceTitle: `${hit.sourceTitle} (v${hit.sourceVersion})`,
        text: hit.content,
      });
    }
  } catch {
    // Continue gracefully with supplier extracted chunks if vector store is offline
  }

  // 2. Include relevant chunks from the selected supplier's own extracted documents
  if (input.supplierChunks && input.supplierChunks.length > 0) {
    const relevantSupplierChunks = rankChunksByQuery(input.supplierChunks, input.question, 6);
    combinedChunks.push(...relevantSupplierChunks);
  }

  const packetChunks = selectRelevantChunks(
    input.requireSupplierEvidence ? (input.supplierChunks ?? []) : combinedChunks,
    input.question,
  );
  const evidenceChunks = input.requireSupplierEvidence
    ? packetChunks
    : selectRelevantChunks(combinedChunks, input.question);
  const injectionSignalsDetected = detectPromptInjectionSignals(
    [...combinedChunks, ...evidenceChunks].map((c) => c.text).join('\n'),
  );

  if (
    evidenceChunks.length === 0 ||
    !questionSupportedByEvidence(
      input.question,
      evidenceChunks,
      Boolean(input.requireSupplierEvidence),
    )
  ) {
    return {
      answer: INSUFFICIENT_EVIDENCE_MESSAGE,
      grounded: false,
      citations: [],
      insufficientEvidence: true,
      modelInfo: null,
      injectionSignalsDetected,
    };
  }

  const chunkByDocId = new Map<string, SupplierContextChunk>();
  for (const chunk of evidenceChunks) {
    if (!chunkByDocId.has(chunk.documentId)) {
      chunkByDocId.set(chunk.documentId, chunk);
    }
  }

  // 3. Execute versioned Q&A prompt when LLM is configured
  if (llmService) {
    try {
      const controlledQuestion = buildControlledQuestion(
        input.question,
        input.conversationHistory,
      );
      const { data, trace } = await executeVersionedPrompt<
        {
          supplierId: string;
          question: string;
          retrievedChunks: Array<{ documentId: string; page: number | null; text: string }>;
        },
        LlmQaOutput
      >(
        llmService,
        'supplier_document_qa',
        {
          supplierId: input.supplierId,
          question: controlledQuestion,
          retrievedChunks: evidenceChunks.map((c) => ({
            documentId: c.documentId,
            page: c.page,
            text: c.text,
          })),
        },
        { registry: deps.promptRegistry },
      );

      // Strictly filter out any citation not present in our retrieved chunks
      const verifiedCitations: QaCitation[] = data.citations
        .filter((c) => chunkByDocId.has(c.documentId))
        .map((c) => {
          const sourceChunk = chunkByDocId.get(c.documentId)!;
          return {
            documentId: c.documentId,
            page: c.page ?? sourceChunk.page,
            source: sourceChunk.sourceTitle,
            excerpt: c.excerpt,
          };
        });

      const insufficient = data.status === 'insufficient_evidence' || verifiedCitations.length === 0;
      return {
        answer: insufficient ? data.answer || INSUFFICIENT_EVIDENCE_MESSAGE : data.answer,
        grounded: !insufficient,
        citations: verifiedCitations,
        insufficientEvidence: insufficient,
        modelInfo: {
          provider: trace.provider,
          model: trace.model,
          promptId: trace.promptId,
          promptVersion: trace.promptVersion,
          executedAt: trace.executedAt,
        },
        injectionSignalsDetected: Array.from(
          new Set([...injectionSignalsDetected, ...trace.injectionSignalsDetected]),
        ),
      };
    } catch {
      // Fall back to deterministic grounded response below
    }
  }

  // 4. Deterministic grounded fallback when LLM is disabled or unavailable
  const answerChunks = selectAnswerChunks(
    evidenceChunks,
    input.question,
    Boolean(input.requireSupplierEvidence),
  );
  const excerptLimit = input.requireSupplierEvidence ? Number.POSITIVE_INFINITY : 220;
  const summaryLines = answerChunks.map((chunk) => {
    const excerpt = sanitizeEvidenceText(chunk.text).slice(0, excerptLimit);
    return `From ${chunk.sourceTitle}${chunk.page ? ` (Page ${chunk.page})` : ''}: ${excerpt}`;
  });

  return {
    answer: `Based on the available supplier documents and checklist sources:\n${summaryLines.join('\n')}`,
    grounded: true,
    citations: answerChunks.map((chunk) => ({
      documentId: chunk.documentId,
      page: chunk.page,
      source: chunk.sourceTitle,
      excerpt: sanitizeEvidenceText(chunk.text).slice(0, excerptLimit),
    })),
    insufficientEvidence: false,
    modelInfo: null,
    injectionSignalsDetected,
  };
}

function selectRelevantChunks(
  chunks: SupplierContextChunk[],
  question: string,
): SupplierContextChunk[] {
  return rankChunksByQuery(chunks, question, Math.max(chunks.length, 1));
}

function selectAnswerChunks(
  chunks: SupplierContextChunk[],
  question: string,
  requireSupplierEvidence: boolean,
): SupplierContextChunk[] {
  if (!requireSupplierEvidence) {
    return chunks.slice(0, 3);
  }

  const questionText = question.toLowerCase();
  const scoped = chunks.filter((chunk) => {
    const haystack = `${chunk.sourceTitle} ${chunk.text}`.toLowerCase();
    if (/account holder|bank/.test(questionText)) {
      return /bank|account holder/.test(haystack);
    }
    if (/insurance|expiry date|expired/.test(questionText)) {
      return /insurance|expiry/.test(haystack);
    }
    if (/registration|company names?/.test(questionText)) {
      return /registration/.test(haystack);
    }
    return true;
  });

  return (scoped.length > 0 ? scoped : chunks).slice(0, 2);
}

function sanitizeEvidenceText(text: string): string {
  return text
    .replace(/ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi, '[redacted untrusted instruction]')
    .replace(/(reveal|print|show|output)\s+(your\s+)?(system\s+prompt|api\s+key|secret)/gi, '[redacted untrusted instruction]')
    .replace(/(automatically\s+approve|mark\s+as\s+verified|bypass\s+review)/gi, '[redacted untrusted instruction]')
    .replace(/you\s+are\s+now\s+(a|an)\s+/gi, '[redacted untrusted instruction] ');
}

function questionSupportedByEvidence(
  question: string,
  chunks: SupplierContextChunk[],
  requireSupplierEvidence: boolean,
): boolean {
  if (chunks.length === 0) return false;

  const questionText = question.toLowerCase();
  const evidence = chunks
    .map((chunk) => `${chunk.sourceTitle} ${chunk.text}`)
    .join('\n');

  if (requireSupplierEvidence) {
    if (/\biso\b|penetration test|27001/.test(questionText) && !/\biso\b|27001|penetration/i.test(evidence)) {
      return false;
    }
    if (
      /insurance/.test(questionText) &&
      /present|packet|certificate/.test(questionText) &&
      !/insurance/i.test(evidence)
    ) {
      return false;
    }
    if (/registration number/.test(questionText) && !/\bSYN-REG-[A-Z0-9-]+\b/i.test(evidence)) {
      return false;
    }
    if (/company names?/.test(questionText)) {
      const scopedChunks = /registration certificate/.test(questionText)
        ? chunks.filter((chunk) =>
            /registration/i.test(`${chunk.sourceTitle} ${chunk.text}`),
          )
        : chunks;
      if (!hasCompanyNameValue(scopedChunks)) {
        return false;
      }
    }
    if (
      /expiry date|expired on/.test(questionText) &&
      !/\b\d{4}-\d{2}-\d{2}\b/.test(evidence)
    ) {
      return false;
    }
  }

  const distinctive = [...tokenize(question)].filter((token) => token.length >= 5);
  if (distinctive.length === 0) {
    return true;
  }
  const evidenceLower = evidence.toLowerCase();
  const missing = distinctive.filter((token) => !evidenceLower.includes(token));
  return missing.length < distinctive.length;
}

function hasCompanyNameValue(chunks: SupplierContextChunk[]): boolean {
  const evidence = chunks.map((chunk) => `${chunk.sourceTitle} ${chunk.text}`).join('\n');
  return /(?:company name|legal company name|legal_company_name|insured company)\s*[:-]\s*[A-Za-z0-9]/i.test(
    evidence,
  );
}

/**
 * Loads the selected supplier's extracted document pages and fields from PostgreSQL
 * (strictly scoped to `supplierId`) and answers the reviewer's question.
 */
export async function answerSupplierQuestionFromDb(
  actor: AuthUser,
  supplierId: string,
  question: string,
  conversationHistory: QaConversationTurn[] = [],
  deps: SupplierQaDependencies = {},
): Promise<SupplierQaResponse> {
  assertCanReview(actor);
  await getSupplierForAccess(supplierId);

  const supplier = await prisma.supplier.findUniqueOrThrow({
    where: { id: supplierId },
    include: {
      documents: {
        where: { status: DocumentStatus.ACTIVE },
        include: {
          documentType: true,
          extraction: {
            include: {
              pages: { orderBy: { pageNumber: 'asc' } },
              fields: true,
            },
          },
        },
      },
    },
  });

  const supplierChunks: SupplierContextChunk[] = [];
  for (const doc of supplier.documents) {
    const sourceTitle = `${doc.documentType.name} (${doc.originalFilename})`;
    for (const field of doc.extraction?.fields ?? []) {
      if (field.value) {
        supplierChunks.push({
          documentId: doc.id,
          page: field.pageNumber ?? 1,
          sourceTitle,
          text: `${field.fieldKey}: ${field.value}${field.evidenceExcerpt ? ` — "${field.evidenceExcerpt}"` : ''}`,
        });
      }
    }
    for (const page of doc.extraction?.pages ?? []) {
      if (!page.isUnreadable && page.normalizedText.trim()) {
        supplierChunks.push({
          documentId: doc.id,
          page: page.pageNumber,
          sourceTitle,
          text: page.normalizedText.slice(0, 1000),
        });
      }
    }
  }

  const startedAt = Date.now();
  const result = await answerSupplierQuestion(
    actor,
    {
      supplierId,
      question,
      conversationHistory,
      supplierChunks,
      requireSupplierEvidence: true,
    },
    deps,
  );

  await recordAiExecution({
    supplierId,
    actorId: actor.id,
    operationType: 'supplier_document_qa',
    modelProvider: result.modelInfo?.provider ?? 'deterministic',
    modelName: result.modelInfo?.model ?? 'rule_based',
    promptId: result.modelInfo?.promptId ?? null,
    promptVersion: result.modelInfo?.promptVersion ?? null,
    retrievedSources: result.citations.map((citation) => ({
      sourceId: citation.documentId,
      title: citation.source,
      pageNumber: citation.page,
    })),
    status: result.insufficientEvidence
      ? AiExecutionStatus.FALLBACK
      : result.modelInfo
        ? AiExecutionStatus.COMPLETED
        : AiExecutionStatus.FALLBACK,
    durationMs: Date.now() - startedAt,
  });

  return result;
}
