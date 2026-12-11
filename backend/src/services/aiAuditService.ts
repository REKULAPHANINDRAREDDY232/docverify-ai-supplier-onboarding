import { AiExecutionStatus, Prisma } from '@prisma/client';
import { sanitizeLlmErrorText } from '../llm/types';
import { prisma } from '../lib/prisma';
import { AppError } from '../middleware/errorHandler';

export interface RetrievedSourceAuditRef {
  sourceId: string;
  version?: string | null;
  title?: string | null;
  pageNumber?: number | null;
}

export interface RecordAiExecutionInput {
  supplierId?: string | null;
  documentId?: string | null;
  reviewActionId?: string | null;
  actorId?: string | null;
  operationType: string;
  modelProvider?: string | null;
  modelName?: string | null;
  modelConfig?: Record<string, unknown> | null;
  promptId?: string | null;
  promptVersion?: string | null;
  embeddingModel?: string | null;
  retrievedSources?: RetrievedSourceAuditRef[] | null;
  status: AiExecutionStatus;
  durationMs: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  reviewerCorrections?: Record<string, unknown> | null;
}

export interface AiExecutionListQuery {
  supplierId?: string;
  documentId?: string;
  operationType?: string;
  status?: AiExecutionStatus;
  promptId?: string;
  limit?: number;
}

const SENSITIVE_KEYS = new Set([
  'apikey',
  'api_key',
  'authorization',
  'token',
  'secret',
  'password',
  'rawtext',
  'normalizedtext',
  'documenttext',
  'content',
]);

/**
 * Recursively strips sensitive keys (API keys, raw document text) and redacts
 * Bearer/sk- tokens before persisting any JSON into `ai_execution_logs`.
 */
export function sanitizeAiAuditPayload(
  value: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!value) return null;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      continue;
    }
    if (typeof val === 'string') {
      out[key] = sanitizeLlmErrorText(val).slice(0, 500);
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = sanitizeAiAuditPayload(val as Record<string, unknown>);
    } else {
      out[key] = val;
    }
  }
  return out;
}

export function buildAiExecutionRecordData(
  input: RecordAiExecutionInput,
): Prisma.AiExecutionLogCreateInput {
  const safeConfig = sanitizeAiAuditPayload(input.modelConfig);
  const safeCorrections = sanitizeAiAuditPayload(input.reviewerCorrections);
  const safeError = input.errorMessage
    ? sanitizeLlmErrorText(input.errorMessage).slice(0, 500)
    : null;

  const safeSources = input.retrievedSources
    ? input.retrievedSources.map((src) => ({
        sourceId: src.sourceId,
        version: src.version ?? null,
        title: src.title ? src.title.slice(0, 160) : null,
        pageNumber: src.pageNumber ?? null,
      }))
    : null;

  return {
    supplierId: input.supplierId ?? null,
    documentId: input.documentId ?? null,
    reviewActionId: input.reviewActionId ?? null,
    actorId: input.actorId ?? null,
    operationType: input.operationType,
    modelProvider: input.modelProvider ?? null,
    modelName: input.modelName ?? null,
    modelConfig: safeConfig ? (safeConfig as Prisma.InputJsonValue) : Prisma.JsonNull,
    promptId: input.promptId ?? null,
    promptVersion: input.promptVersion ?? null,
    embeddingModel: input.embeddingModel ?? null,
    retrievedSources: safeSources ? (safeSources as Prisma.InputJsonValue) : Prisma.JsonNull,
    status: input.status,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    errorCode: input.errorCode ?? null,
    errorMessage: safeError,
    reviewerCorrections: safeCorrections
      ? (safeCorrections as Prisma.InputJsonValue)
      : Prisma.JsonNull,
  };
}

/**
 * Append-only AI execution logger. Records every AI execution with full model,
 * prompt version, source version, duration, and sanitized error traceability.
 */
export async function recordAiExecution(input: RecordAiExecutionInput) {
  const data = buildAiExecutionRecordData(input);
  return prisma.aiExecutionLog.create({ data });
}

/**
 * Admin-only read query for AI execution history, enriched with human review
 * decision references for the associated supplier.
 */
export async function listAiExecutionLogsAdmin(query: AiExecutionListQuery = {}) {
  const where: Prisma.AiExecutionLogWhereInput = {};
  if (query.supplierId) where.supplierId = query.supplierId;
  if (query.documentId) where.documentId = query.documentId;
  if (query.operationType) where.operationType = query.operationType;
  if (query.status) where.status = query.status;
  if (query.promptId) where.promptId = query.promptId;

  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const logs = await prisma.aiExecutionLog.findMany({
    where,
    orderBy: { executedAt: 'desc' },
    take: limit,
  });

  const supplierIds = Array.from(
    new Set(logs.map((l) => l.supplierId).filter((id): id is string => Boolean(id))),
  );
  const decisions =
    supplierIds.length > 0
      ? await prisma.reviewAction.findMany({
          where: { supplierId: { in: supplierIds } },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            supplierId: true,
            decision: true,
            reviewerId: true,
            createdAt: true,
          },
        })
      : [];

  const decisionsBySupplier = new Map<string, typeof decisions>();
  for (const dec of decisions) {
    const list = decisionsBySupplier.get(dec.supplierId) ?? [];
    list.push(dec);
    decisionsBySupplier.set(dec.supplierId, list);
  }

  return logs.map((log) => ({
    ...log,
    humanDecisions: log.supplierId ? (decisionsBySupplier.get(log.supplierId) ?? []) : [],
  }));
}

export async function getAiExecutionLogByIdAdmin(id: string) {
  const log = await prisma.aiExecutionLog.findUnique({ where: { id } });
  if (!log) {
    throw new AppError(404, 'AI execution log not found');
  }
  const humanDecisions = log.supplierId
    ? await prisma.reviewAction.findMany({
        where: { supplierId: log.supplierId },
        orderBy: { createdAt: 'desc' },
        select: { id: true, decision: true, reviewerId: true, createdAt: true },
      })
    : [];

  return { ...log, humanDecisions };
}
