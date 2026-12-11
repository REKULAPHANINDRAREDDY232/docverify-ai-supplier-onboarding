import { UserRole } from '@prisma/client';
import { AppError } from '../middleware/errorHandler';
import { createDefaultEmbeddingProvider, type EmbeddingProvider } from './embeddingProvider';

export interface RetrievalActor {
  role: UserRole;
  supplierId?: string | null;
}
import {
  createDefaultVectorStore,
  type KnowledgeChunkPayload,
  type VectorStore,
} from './vectorStore';

export interface SemanticRetrievalQuery {
  query: string;
  workspaceId?: string;
  supplierId?: string;
  documentType?: string;
  checklistItemId?: string;
  sourceId?: string;
  sourceVersion?: string;
  topK?: number;
  minSimilarity?: number;
}

export interface RetrievedSourceChunk {
  chunkId: string;
  score: number;
  content: string;
  sourceId: string;
  sourceTitle: string;
  sourceVersion: string;
  effectiveDate: string;
  documentType: string | null;
  pageNumber: number;
  checklistItemId: string | null;
  workspaceId: string;
  supplierId: string | null;
}

export interface SemanticRetrievalResult {
  status: 'found' | 'empty';
  hasSufficientContext: boolean;
  query: string;
  topK: number;
  minSimilarity: number;
  chunks: RetrievedSourceChunk[];
  message: string | null;
}

export interface SemanticRetrievalServiceConfig {
  embeddingProvider?: EmbeddingProvider;
  vectorStore?: VectorStore;
  defaultTopK?: number;
  defaultMinSimilarity?: number;
}

/**
 * Prevents unauthorized cross-supplier document retrieval.
 * - SUPPLIER_CONTACT may only query their own supplierId.
 * - REVIEWER and ADMIN may query any supplier they are authorized to review.
 */
export function assertSupplierRetrievalAccess(
  actor: RetrievalActor,
  requestedSupplierId: string,
): void {
  if (actor.role === UserRole.SUPPLIER_CONTACT && actor.supplierId !== requestedSupplierId) {
    throw new AppError(403, 'Forbidden: cannot retrieve documents belonging to another supplier');
  }
}

function mapPayloadToChunk(
  id: string,
  score: number,
  payload: KnowledgeChunkPayload,
): RetrievedSourceChunk {
  return {
    chunkId: id,
    score: Number(score.toFixed(4)),
    content: payload.content,
    sourceId: payload.sourceId,
    sourceTitle: payload.sourceTitle,
    sourceVersion: payload.sourceVersion,
    effectiveDate: payload.effectiveDate,
    documentType: payload.documentType,
    pageNumber: payload.pageNumber,
    checklistItemId: payload.checklistItemId,
    workspaceId: payload.workspaceId,
    supplierId: payload.supplierId ?? null,
  };
}

/**
 * Reusable semantic retrieval service for:
 * - Checklist-based verification (US-05)
 * - Evidence-linked explanation generation (US-06)
 * - Supplier document Q&A (US-10)
 *
 * Always enforces approved-only, active-only, workspace-isolated, and
 * similarity-thresholded retrieval so the LLM never answers from unrelated
 * or unapproved context.
 */
export class SemanticRetrievalService {
  private readonly embeddingProvider: EmbeddingProvider;
  private readonly vectorStore: VectorStore;
  private readonly defaultTopK: number;
  private readonly defaultMinSimilarity: number;

  constructor(config: SemanticRetrievalServiceConfig = {}) {
    this.embeddingProvider = config.embeddingProvider ?? createDefaultEmbeddingProvider();
    this.vectorStore = config.vectorStore ?? createDefaultVectorStore();
    this.defaultTopK = config.defaultTopK ?? 5;
    this.defaultMinSimilarity = config.defaultMinSimilarity ?? 0.15;
  }

  async retrieve(input: SemanticRetrievalQuery): Promise<SemanticRetrievalResult> {
    const query = input.query.trim();
    const topK = Math.min(Math.max(input.topK ?? this.defaultTopK, 1), 20);
    const minSimilarity = Math.min(Math.max(input.minSimilarity ?? this.defaultMinSimilarity, 0), 1);

    if (!query) {
      return {
        status: 'empty',
        hasSufficientContext: false,
        query,
        topK,
        minSimilarity,
        chunks: [],
        message: 'Query text is empty; no guidance retrieved.',
      };
    }

    const [queryVector] = await this.embeddingProvider.embed([query]);
    const rawHits = await this.vectorStore.search(
      queryVector,
      {
        workspaceId: input.workspaceId ?? 'default',
        supplierId: input.supplierId,
        onlyApproved: true,
        onlyActive: true,
        documentType: input.documentType,
        checklistItemId: input.checklistItemId,
        sourceId: input.sourceId,
        sourceVersion: input.sourceVersion,
      },
      topK,
    );

    const filtered = rawHits
      .filter((hit) => hit.score >= minSimilarity)
      .map((hit) => mapPayloadToChunk(hit.id, hit.score, hit.payload));

    if (filtered.length === 0) {
      return {
        status: 'empty',
        hasSufficientContext: false,
        query,
        topK,
        minSimilarity,
        chunks: [],
        message: 'No approved relevant guidance chunks met the similarity threshold.',
      };
    }

    return {
      status: 'found',
      hasSufficientContext: true,
      query,
      topK,
      minSimilarity,
      chunks: filtered,
      message: null,
    };
  }

  /**
   * Reusable helper for US-05 checklist-based verification.
   */
  async retrieveForChecklistVerification(params: {
    workspaceId?: string;
    checklistItemId: string;
    checklistCriteria: string;
    documentType?: string;
    sourceVersion?: string;
    topK?: number;
    minSimilarity?: number;
  }): Promise<SemanticRetrievalResult> {
    return this.retrieve({
      query: params.checklistCriteria,
      workspaceId: params.workspaceId,
      checklistItemId: params.checklistItemId,
      documentType: params.documentType,
      sourceVersion: params.sourceVersion,
      topK: params.topK,
      minSimilarity: params.minSimilarity,
    });
  }

  /**
   * Reusable helper for US-06 evidence-linked explanation generation.
   */
  async retrieveForEvidenceExplanation(params: {
    workspaceId?: string;
    findingText: string;
    documentType?: string;
    topK?: number;
    minSimilarity?: number;
  }): Promise<SemanticRetrievalResult> {
    return this.retrieve({
      query: params.findingText,
      workspaceId: params.workspaceId,
      documentType: params.documentType,
      topK: params.topK,
      minSimilarity: params.minSimilarity,
    });
  }

  /**
   * Reusable helper for US-10 supplier document Q&A with strict supplier access isolation.
   */
  async retrieveForSupplierQa(
    actor: RetrievalActor,
    params: {
      workspaceId?: string;
      supplierId: string;
      question: string;
      documentType?: string;
      topK?: number;
      minSimilarity?: number;
    },
  ): Promise<SemanticRetrievalResult> {
    assertSupplierRetrievalAccess(actor, params.supplierId);
    return this.retrieve({
      query: params.question,
      workspaceId: params.workspaceId,
      supplierId: params.supplierId,
      documentType: params.documentType,
      topK: params.topK,
      minSimilarity: params.minSimilarity,
    });
  }
}
