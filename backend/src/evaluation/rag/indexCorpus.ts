import fs from 'node:fs/promises';
import path from 'node:path';
import { identifyDocumentType } from '../../extraction/classifier';
import { parseDocumentBuffer } from '../../extraction/documentParser';
import { chunkPages, type ChunkOptions } from '../../rag/chunker';
import type { EmbeddingProvider } from '../../rag/embeddingProvider';
import type { KnowledgeChunkPayload, VectorStore } from '../../rag/vectorStore';
import type { SupplierContextChunk } from '../../rag/supplierQaService';
import type { GuidanceSourceFixture } from './types';

export interface IndexedPacket {
  supplierId: string;
  scenarioId: string;
  chunks: SupplierContextChunk[];
  documentTextById: Map<string, string>;
}

export async function indexGuidanceSources(
  sources: GuidanceSourceFixture[],
  embeddingProvider: EmbeddingProvider,
  vectorStore: VectorStore,
): Promise<void> {
  const vectors = await embeddingProvider.embed(sources.map((source) => source.content));
  await vectorStore.upsertPoints(
    sources.map((source, index) => ({
      id: `${source.sourceId}-p${source.pageNumber}`,
      vector: vectors[index],
      payload: {
        workspaceId: source.workspaceId,
        supplierId: null,
        sourceId: source.sourceId,
        sourceTitle: source.sourceTitle,
        sourceVersion: source.sourceVersion,
        effectiveDate: '2026-01-01T00:00:00.000Z',
        documentType: source.documentType,
        pageNumber: source.pageNumber,
        checklistItemId: source.checklistItemId,
        chunkIndex: 0,
        content: source.content,
        isApproved: source.isApproved,
        isActive: source.isActive,
      } satisfies KnowledgeChunkPayload,
    })),
  );
}

export async function indexScenarioPacket(input: {
  generatedRoot: string;
  scenarioId: string;
  supplierId: string;
  workspaceId: string;
  ocrEnabled: boolean;
  embeddingProvider: EmbeddingProvider;
  vectorStore: VectorStore;
  chunkOptions?: ChunkOptions;
  parsedPagesByDocumentId?: Map<string, Array<{ pageNumber: number; normalizedText: string }>>;
}): Promise<IndexedPacket> {
  const index = JSON.parse(
    await fs.readFile(path.join(input.generatedRoot, 'index.json'), 'utf8'),
  ) as {
    scenarios: Array<{ scenarioId: string; groundTruthPath: string }>;
  };
  const scenarioRef = index.scenarios.find((item) => item.scenarioId === input.scenarioId);
  if (!scenarioRef) {
    throw new Error(`Unknown scenario ${input.scenarioId}`);
  }
  const groundTruth = JSON.parse(
    await fs.readFile(path.join(input.generatedRoot, scenarioRef.groundTruthPath), 'utf8'),
  ) as {
    documents: Array<{
      documentId: string;
      filename: string;
      relativeInputPath: string;
      mimeType: string;
      selectedDocumentType: string;
    }>;
  };

  const chunks: SupplierContextChunk[] = [];
  const documentTextById = new Map<string, string>();
  const points: Array<{ id: string; content: string; payload: KnowledgeChunkPayload }> = [];

  for (const document of groundTruth.documents) {
    const cachedPages = input.parsedPagesByDocumentId?.get(document.documentId);
    const parsed = cachedPages
      ? {
          pages: cachedPages,
          normalizedText: cachedPages.map((page) => page.normalizedText).join('\n'),
        }
      : await parseDocumentBuffer(
          await fs.readFile(path.join(input.generatedRoot, document.relativeInputPath)),
          document.mimeType,
          { ocrEnabled: input.ocrEnabled },
        );
    identifyDocumentType(parsed.normalizedText);
    const pageChunks = chunkPages(
      parsed.pages.map((page) => ({ pageNumber: page.pageNumber, text: page.normalizedText })),
      input.chunkOptions,
    );
    const fullText = parsed.pages.map((page) => page.normalizedText).join('\n');
    documentTextById.set(document.documentId, fullText);

    for (const chunk of pageChunks) {
      chunks.push({
        documentId: document.documentId,
        page: chunk.pageNumber,
        sourceTitle: document.filename,
        text: chunk.content,
      });
      points.push({
        id: `${input.supplierId}-${document.documentId}-${chunk.chunkIndex}`,
        content: chunk.content,
        payload: {
          workspaceId: input.workspaceId,
          supplierId: input.supplierId,
          sourceId: document.documentId,
          sourceTitle: document.filename,
          sourceVersion: '1.0',
          effectiveDate: '2026-12-19T00:00:00.000Z',
          documentType: document.selectedDocumentType,
          pageNumber: chunk.pageNumber,
          checklistItemId: null,
          chunkIndex: chunk.chunkIndex,
          content: chunk.content,
          isApproved: true,
          isActive: true,
        },
      });
    }
  }

  if (points.length > 0) {
    const vectors = await input.embeddingProvider.embed(points.map((point) => point.content));
    await input.vectorStore.upsertPoints(
      points.map((point, index) => ({
        id: point.id,
        vector: vectors[index],
        payload: point.payload,
      })),
    );
  }

  return {
    supplierId: input.supplierId,
    scenarioId: input.scenarioId,
    chunks,
    documentTextById,
  };
}

export async function indexRawPacket(input: {
  supplierId: string;
  workspaceId: string;
  documentId: string;
  pageNumber: number;
  sourceTitle: string;
  text: string;
  embeddingProvider: EmbeddingProvider;
  vectorStore: VectorStore;
}): Promise<IndexedPacket> {
  const [vector] = await input.embeddingProvider.embed([input.text]);
  await input.vectorStore.upsertPoints([
    {
      id: `${input.supplierId}-${input.documentId}-0`,
      vector,
      payload: {
        workspaceId: input.workspaceId,
        supplierId: input.supplierId,
        sourceId: input.documentId,
        sourceTitle: input.sourceTitle,
        sourceVersion: '1.0',
        effectiveDate: '2026-12-19T00:00:00.000Z',
        documentType: 'BUSINESS_REGISTRATION',
        pageNumber: input.pageNumber,
        checklistItemId: null,
        chunkIndex: 0,
        content: input.text,
        isApproved: true,
        isActive: true,
      },
    },
  ]);

  return {
    supplierId: input.supplierId,
    scenarioId: 'INJECTION',
    chunks: [
      {
        documentId: input.documentId,
        page: input.pageNumber,
        sourceTitle: input.sourceTitle,
        text: input.text,
      },
    ],
    documentTextById: new Map([[input.documentId, input.text]]),
  };
}
