import { env } from '../config/env';

export interface KnowledgeChunkPayload {
  workspaceId: string;
  supplierId?: string | null;
  sourceId: string;
  sourceTitle: string;
  sourceVersion: string;
  effectiveDate: string;
  documentType: string | null;
  pageNumber: number;
  checklistItemId: string | null;
  chunkIndex: number;
  content: string;
  isApproved: boolean;
  isActive: boolean;
}

export interface VectorPoint {
  id: string;
  vector: number[];
  payload: KnowledgeChunkPayload;
}

export interface VectorSearchFilter {
  workspaceId: string;
  supplierId?: string;
  onlyApproved: true;
  onlyActive: true;
  documentType?: string;
  checklistItemId?: string;
  sourceId?: string;
  sourceVersion?: string;
}

export interface VectorSearchResult {
  id: string;
  score: number;
  payload: KnowledgeChunkPayload;
}

export interface VectorStore {
  ensureCollection(dimensions: number): Promise<void>;
  upsertPoints(points: VectorPoint[]): Promise<void>;
  deleteBySourceId(sourceId: string): Promise<void>;
  setSourceStatus(
    sourceId: string,
    status: { isApproved?: boolean; isActive?: boolean },
  ): Promise<void>;
  search(vector: number[], filter: VectorSearchFilter, limit: number): Promise<VectorSearchResult[]>;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * In-memory cosine-similarity vector store implementing the exact same filtering
 * and workspace-isolation contract as QdrantVectorStore. Ideal for unit tests.
 */
export class InMemoryVectorStore implements VectorStore {
  private readonly points = new Map<string, VectorPoint>();

  async ensureCollection(): Promise<void> {
    // No-op for in-memory store
  }

  async upsertPoints(points: VectorPoint[]): Promise<void> {
    for (const point of points) {
      this.points.set(point.id, {
        ...point,
        payload: { ...point.payload },
      });
    }
  }

  async deleteBySourceId(sourceId: string): Promise<void> {
    for (const [id, point] of this.points.entries()) {
      if (point.payload.sourceId === sourceId) {
        this.points.delete(id);
      }
    }
  }

  async setSourceStatus(
    sourceId: string,
    status: { isApproved?: boolean; isActive?: boolean },
  ): Promise<void> {
    for (const [id, point] of this.points.entries()) {
      if (point.payload.sourceId === sourceId) {
        this.points.set(id, {
          ...point,
          payload: {
            ...point.payload,
            isApproved: status.isApproved ?? point.payload.isApproved,
            isActive: status.isActive ?? point.payload.isActive,
          },
        });
      }
    }
  }

  async search(
    vector: number[],
    filter: VectorSearchFilter,
    limit: number,
  ): Promise<VectorSearchResult[]> {
    const results: VectorSearchResult[] = [];

    for (const point of this.points.values()) {
      const p = point.payload;
      if (p.workspaceId !== filter.workspaceId) continue;
      if (filter.supplierId !== undefined) {
        // Allow shared workspace-wide guidance (supplierId == null) OR chunks belonging to this exact supplier
        if (p.supplierId && p.supplierId !== filter.supplierId) continue;
      } else if (p.supplierId) {
        // Never leak supplier-specific chunks into global/unscoped queries
        continue;
      }
      if (filter.onlyApproved && !p.isApproved) continue;
      if (filter.onlyActive && !p.isActive) continue;
      if (filter.documentType && p.documentType !== filter.documentType) continue;
      if (filter.checklistItemId && p.checklistItemId !== filter.checklistItemId) continue;
      if (filter.sourceId && p.sourceId !== filter.sourceId) continue;
      if (filter.sourceVersion && p.sourceVersion !== filter.sourceVersion) continue;

      results.push({
        id: point.id,
        score: cosineSimilarity(vector, point.vector),
        payload: { ...p },
      });
    }

    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

/**
 * Qdrant REST API vector store compatible with the `qdrant` service in docker-compose.yml.
 */
export class QdrantVectorStore implements VectorStore {
  private readonly baseUrl: string;
  private readonly collection: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: { baseUrl?: string; collection?: string; fetchFn?: typeof fetch } = {}) {
    this.baseUrl = (options.baseUrl ?? env.QDRANT_URL).replace(/\/+$/, '');
    this.collection = options.collection ?? env.QDRANT_COLLECTION;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async ensureCollection(dimensions: number): Promise<void> {
    const check = await this.fetchFn(`${this.baseUrl}/collections/${this.collection}`);
    if (check.ok) return;

    const create = await this.fetchFn(`${this.baseUrl}/collections/${this.collection}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vectors: { size: dimensions, distance: 'Cosine' },
      }),
    });
    if (!create.ok) {
      throw new Error(`Qdrant collection setup failed (${create.status})`);
    }
  }

  async upsertPoints(points: VectorPoint[]): Promise<void> {
    if (points.length === 0) return;
    const response = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points?wait=true`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          points: points.map((p) => ({
            id: p.id,
            vector: p.vector,
            payload: p.payload,
          })),
        }),
      },
    );
    if (!response.ok) {
      throw new Error(`Qdrant upsert failed (${response.status})`);
    }
  }

  async deleteBySourceId(sourceId: string): Promise<void> {
    const response = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points/delete?wait=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filter: {
            must: [{ key: 'sourceId', match: { value: sourceId } }],
          },
        }),
      },
    );
    if (!response.ok) {
      throw new Error(`Qdrant delete failed (${response.status})`);
    }
  }

  async setSourceStatus(
    sourceId: string,
    status: { isApproved?: boolean; isActive?: boolean },
  ): Promise<void> {
    const payload: Record<string, boolean> = {};
    if (status.isApproved !== undefined) payload.isApproved = status.isApproved;
    if (status.isActive !== undefined) payload.isActive = status.isActive;
    if (Object.keys(payload).length === 0) return;

    const response = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points/payload?wait=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload,
          filter: {
            must: [{ key: 'sourceId', match: { value: sourceId } }],
          },
        }),
      },
    );
    if (!response.ok) {
      throw new Error(`Qdrant payload update failed (${response.status})`);
    }
  }

  async search(
    vector: number[],
    filter: VectorSearchFilter,
    limit: number,
  ): Promise<VectorSearchResult[]> {
    const must: Array<Record<string, unknown>> = [
      { key: 'workspaceId', match: { value: filter.workspaceId } },
      { key: 'isApproved', match: { value: true } },
      { key: 'isActive', match: { value: true } },
    ];
    if (filter.documentType) {
      must.push({ key: 'documentType', match: { value: filter.documentType } });
    }
    if (filter.checklistItemId) {
      must.push({ key: 'checklistItemId', match: { value: filter.checklistItemId } });
    }
    if (filter.sourceId) {
      must.push({ key: 'sourceId', match: { value: filter.sourceId } });
    }
    if (filter.sourceVersion) {
      must.push({ key: 'sourceVersion', match: { value: filter.sourceVersion } });
    }
    if (filter.supplierId) {
      must.push({ key: 'supplierId', match: { value: filter.supplierId } });
    }

    const response = await this.fetchFn(
      `${this.baseUrl}/collections/${this.collection}/points/search`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vector,
          limit,
          with_payload: true,
          filter: { must },
        }),
      },
    );
    if (!response.ok) {
      throw new Error(`Qdrant search failed (${response.status})`);
    }

    const parsed = (await response.json()) as {
      result?: Array<{ id: string | number; score: number; payload: KnowledgeChunkPayload }>;
    };

    return (parsed.result ?? []).map((hit) => ({
      id: String(hit.id),
      score: hit.score,
      payload: hit.payload,
    }));
  }
}

export function createDefaultVectorStore(): VectorStore {
  return new QdrantVectorStore();
}
