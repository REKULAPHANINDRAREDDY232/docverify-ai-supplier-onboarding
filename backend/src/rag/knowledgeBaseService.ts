import { createHash, randomUUID } from 'node:crypto';
import { AiExecutionStatus, KnowledgeIngestionStatus, type Prisma } from '@prisma/client';
import { parseDocumentBuffer } from '../extraction/documentParser';
import { writeAuditLog } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { AppError } from '../middleware/errorHandler';
import { recordAiExecution } from '../services/aiAuditService';
import type { AuthUser } from '../types/auth';
import { chunkPages, type PageChunkInput } from './chunker';
import { createDefaultEmbeddingProvider, type EmbeddingProvider } from './embeddingProvider';
import {
  createDefaultVectorStore,
  type KnowledgeChunkPayload,
  type VectorPoint,
  type VectorSearchResult,
  type VectorStore,
} from './vectorStore';

export interface IngestSourceOptions {
  fileBuffer?: Buffer;
  mimeType?: string;
  originalFilename?: string;
  rawText?: string;
  force?: boolean;
  embeddingProvider?: EmbeddingProvider;
  vectorStore?: VectorStore;
}

export interface RetrieveKnowledgeOptions {
  workspaceId?: string;
  documentType?: string;
  checklistItemId?: string;
  sourceId?: string;
  limit?: number;
  embeddingProvider?: EmbeddingProvider;
  vectorStore?: VectorStore;
}

function sha256Hex(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Ingests an approved onboarding ReferenceSource (either an uploaded PDF/JPG/PNG
 * guidance document or text/checklist guidance) into PostgreSQL + VectorStore.
 *
 * Idempotent: prevents duplicate ingestion when contentHash matches an existing
 * COMPLETED ingestion unless `force: true` is specified.
 */
export async function ingestReferenceSource(
  actor: AuthUser,
  sourceId: string,
  options: IngestSourceOptions = {},
) {
  const source = await prisma.referenceSource.findUnique({ where: { id: sourceId } });
  if (!source) {
    throw new AppError(404, 'Reference source not found');
  }

  let pages: PageChunkInput[];
  let contentHash: string;

  if (options.fileBuffer && options.mimeType) {
    contentHash = sha256Hex(options.fileBuffer);
    const parsed = await parseDocumentBuffer(options.fileBuffer, options.mimeType);
    pages = parsed.pages.map((p) => ({
      pageNumber: p.pageNumber,
      text: p.normalizedText,
    }));
  } else {
    const text = (options.rawText ?? source.sourceDescription).trim();
    if (!text) {
      throw new AppError(400, 'Reference source has no content to ingest');
    }
    contentHash = sha256Hex(text);
    pages = [{ pageNumber: 1, text }];
  }

  if (
    source.ingestionStatus === KnowledgeIngestionStatus.COMPLETED &&
    source.contentHash === contentHash &&
    !options.force
  ) {
    return { source, alreadyIngested: true, chunkCount: source.chunkCount };
  }

  await prisma.referenceSource.update({
    where: { id: source.id },
    data: {
      ingestionStatus: KnowledgeIngestionStatus.INGESTING,
      ingestionError: null,
      contentHash,
      originalFilename: options.originalFilename ?? source.originalFilename,
      mimeType: options.mimeType ?? source.mimeType,
    },
  });

  const embeddingProvider = options.embeddingProvider ?? createDefaultEmbeddingProvider();
  const vectorStore = options.vectorStore ?? createDefaultVectorStore();
  const startedAt = Date.now();

  try {
    const chunks = chunkPages(pages);
    if (chunks.length === 0) {
      throw new AppError(400, 'No readable text could be extracted from the reference source');
    }

    const vectors = await embeddingProvider.embed(chunks.map((c) => c.content));
    await vectorStore.ensureCollection(embeddingProvider.dimensions);
    await vectorStore.deleteBySourceId(source.id);

    const points: VectorPoint[] = chunks.map((chunk, idx) => {
      const payload: KnowledgeChunkPayload = {
        workspaceId: source.workspaceId,
        sourceId: source.id,
        sourceTitle: source.title,
        sourceVersion: source.version,
        effectiveDate: source.effectiveDate.toISOString(),
        documentType: source.documentTypeCode ?? null,
        pageNumber: chunk.pageNumber,
        checklistItemId: source.checklistItemId ?? null,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        isApproved: source.isApproved,
        isActive: source.isActive,
      };
      return {
        id: randomUUID(),
        vector: vectors[idx],
        payload,
      };
    });

    await vectorStore.upsertPoints(points);

    const updated = await prisma.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({ where: { sourceId: source.id } });
      await tx.knowledgeChunk.createMany({
        data: chunks.map((chunk, idx) => ({
          sourceId: source.id,
          workspaceId: source.workspaceId,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber,
          content: chunk.content,
          contentHash: chunk.contentHash,
          metadata: points[idx].payload as unknown as Prisma.InputJsonValue,
        })),
      });

      return tx.referenceSource.update({
        where: { id: source.id },
        data: {
          ingestionStatus: KnowledgeIngestionStatus.COMPLETED,
          ingestionError: null,
          chunkCount: chunks.length,
          ingestedAt: new Date(),
        },
      });
    });

    await writeAuditLog({
      actorId: actor.id,
      action: 'ADMIN_KNOWLEDGE_SOURCE_INGESTED',
      entityType: 'ReferenceSource',
      entityId: source.id,
      metadata: {
        title: source.title,
        version: source.version,
        workspaceId: source.workspaceId,
        chunkCount: chunks.length,
        embeddingProvider: embeddingProvider.name,
      },
    });

    await recordAiExecution({
      actorId: actor.id,
      operationType: 'knowledge_ingestion',
      modelProvider: embeddingProvider.name,
      modelName: embeddingProvider.name,
      embeddingModel: embeddingProvider.name,
      retrievedSources: [{ sourceId: source.id, title: source.title, version: source.version }],
      status: AiExecutionStatus.COMPLETED,
      durationMs: Date.now() - startedAt,
    });

    return { source: updated, alreadyIngested: false, chunkCount: chunks.length };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Knowledge ingestion failed';
    await prisma.referenceSource.update({
      where: { id: source.id },
      data: {
        ingestionStatus: KnowledgeIngestionStatus.FAILED,
        ingestionError: message.slice(0, 500),
      },
    });
    await recordAiExecution({
      actorId: actor.id,
      operationType: 'knowledge_ingestion',
      modelProvider: embeddingProvider.name,
      modelName: embeddingProvider.name,
      embeddingModel: embeddingProvider.name,
      status: AiExecutionStatus.FAILED,
      durationMs: Date.now() - startedAt,
      errorCode: 'INGESTION_FAILED',
      errorMessage: message,
    });
    throw error;
  }
}

/**
 * Retrieves approved, active knowledge chunks strictly isolated to the requested workspace.
 */
export async function retrieveKnowledge(
  query: string,
  options: RetrieveKnowledgeOptions = {},
): Promise<VectorSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const embeddingProvider = options.embeddingProvider ?? createDefaultEmbeddingProvider();
  const vectorStore = options.vectorStore ?? createDefaultVectorStore();
  const startedAt = Date.now();

  const [queryVector] = await embeddingProvider.embed([trimmed]);
  const results = await vectorStore.search(
    queryVector,
    {
      workspaceId: options.workspaceId ?? 'default',
      onlyApproved: true,
      onlyActive: true,
      documentType: options.documentType,
      checklistItemId: options.checklistItemId,
      sourceId: options.sourceId,
    },
    Math.min(Math.max(options.limit ?? 5, 1), 20),
  );

  await recordAiExecution({
    operationType: 'knowledge_retrieval',
    modelProvider: embeddingProvider.name,
    modelName: embeddingProvider.name,
    embeddingModel: embeddingProvider.name,
    retrievedSources: results.map((hit) => ({
      sourceId: hit.payload.sourceId,
      title: hit.payload.sourceTitle,
      version: hit.payload.sourceVersion,
      pageNumber: hit.payload.pageNumber,
    })),
    status: results.length > 0 ? AiExecutionStatus.COMPLETED : AiExecutionStatus.FALLBACK,
    durationMs: Date.now() - startedAt,
  });

  return results;
}
