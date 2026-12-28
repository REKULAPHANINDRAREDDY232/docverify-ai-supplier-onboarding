import { AiExecutionStatus, DocumentStatus } from '@prisma/client';
import { createDefaultLlmService, type LlmService } from '../llm/llmClient';
import { prisma } from '../lib/prisma';
import { recordAiExecution } from '../services/aiAuditService';
import {
  executeVersionedPrompt,
  type PromptExecutionTrace,
  type PromptRegistry,
} from '../prompts';
import { SemanticRetrievalService } from '../rag/retrievalService';
import { assertCanReview, getSupplierForAccess } from '../services/accessControl';
import type { AuthUser } from '../types/auth';
import { evaluateChecklistItemFallback } from './checklistFallback';
import {
  runDeterministicVerification,
  type DeterministicDocumentInput,
} from './deterministicRules';
import type {
  ChecklistItemEvaluation,
  SupplierVerificationReport,
  VerificationSourceRef,
  VerificationStatus,
} from './types';

export interface ChecklistItemInput {
  id: string;
  title: string;
  criteria: string;
  documentTypeCode?: string | null;
}

export interface VerificationEngineInput {
  supplierId: string;
  workspaceId?: string;
  profile: {
    legalName: string;
    tradingName: string | null;
    registrationNumber: string | null;
  };
  requiredDocumentTypeCodes: string[];
  activeDocuments: DeterministicDocumentInput[];
  checklistItems: ChecklistItemInput[];
  referenceDate?: Date;
}

export interface VerificationEngineDependencies {
  retrievalService?: SemanticRetrievalService;
  llmService?: LlmService | null;
  promptRegistry?: PromptRegistry;
  checklistTopK?: number;
}

interface LlmChecklistOutput {
  items: Array<{
    itemId: string;
    suggestedStatus: 'pass' | 'fail' | 'needs_review' | 'insufficient_evidence';
    rationale: string;
    evidence: Array<{ documentId: string; page: number | null; excerpt: string }>;
  }>;
  advisoryOnly: true;
}

function mapAiChecklistStatus(
  status: 'pass' | 'fail' | 'needs_review' | 'insufficient_evidence',
): VerificationStatus {
  switch (status) {
    case 'pass':
      return 'PASS';
    case 'fail':
      return 'FAIL';
    case 'insufficient_evidence':
      return 'MISSING';
    default:
      return 'NEEDS_REVIEW';
  }
}

/**
 * Pure, testable US-05 verification engine combining:
 * 1. Deterministic validation rules (documents, types, normalized names/reg numbers, expiry dates)
 * 2. Approved RAG checklist guidance retrieval
 * 3. Optional LLM-assisted checklist interpretation (strictly advisory, never invents rules)
 */
export async function buildSupplierVerificationReport(
  input: VerificationEngineInput,
  deps: VerificationEngineDependencies = {},
): Promise<SupplierVerificationReport> {
  const deterministicFindings = runDeterministicVerification({
    supplierId: input.supplierId,
    profile: input.profile,
    requiredDocumentTypeCodes: input.requiredDocumentTypeCodes,
    activeDocuments: input.activeDocuments,
    referenceDate: input.referenceDate,
  });

  const retrievalService = deps.retrievalService ?? new SemanticRetrievalService();
  const llmService = deps.llmService !== undefined ? deps.llmService : createDefaultLlmService();
  const workspaceId = input.workspaceId ?? 'default';

  // Retrieve approved checklist guidance per checklist item
  const guidanceByItem = new Map<string, VerificationSourceRef[]>();
  for (const item of input.checklistItems) {
    try {
      const retrieved = await retrievalService.retrieveForChecklistVerification({
        workspaceId,
        checklistItemId: item.id,
        checklistCriteria: `${item.title} ${item.criteria}`,
        documentType: item.documentTypeCode ?? undefined,
        topK: deps.checklistTopK ?? 3,
      });
      guidanceByItem.set(
        item.id,
        retrieved.chunks.map((c) => ({
          sourceKind: 'CHECKLIST_GUIDANCE' as const,
          sourceId: c.sourceId,
          title: c.sourceTitle,
          version: c.sourceVersion,
          pageNumber: c.pageNumber,
          excerpt: c.content.slice(0, 260),
        })),
      );
    } catch {
      // If vector store (e.g. Qdrant) is offline, continue gracefully with empty guidance
      guidanceByItem.set(item.id, []);
    }
  }

  // Gather extracted document evidence chunks for checklist evaluation
  const evidenceChunks = input.activeDocuments.flatMap((doc) =>
    doc.fields
      .filter((f) => f.value && f.evidenceExcerpt)
      .map((f) => ({
        documentId: doc.id,
        page: f.pageNumber,
        text: `${f.fieldKey}: ${f.value} ("${f.evidenceExcerpt}")`,
      })),
  );

  let promptTrace: PromptExecutionTrace | null = null;
  let aiEvaluations = new Map<string, LlmChecklistOutput['items'][number]>();

  if (llmService && input.checklistItems.length > 0 && evidenceChunks.length > 0) {
    try {
      const { data, trace } = await executeVersionedPrompt<
        {
          supplierId: string;
          checklistItems: Array<{ itemId: string; title: string; criteria: string }>;
          evidenceChunks: Array<{ documentId: string; page: number | null; text: string }>;
        },
        LlmChecklistOutput
      >(
        llmService,
        'checklist_verification',
        {
          supplierId: input.supplierId,
          checklistItems: input.checklistItems.map((i) => ({
            itemId: i.id,
            title: i.title,
            criteria: i.criteria,
          })),
          evidenceChunks,
        },
        { registry: deps.promptRegistry },
      );
      promptTrace = trace;
      aiEvaluations = new Map(data.items.map((item) => [item.itemId, item]));
    } catch {
      // Fall back to deterministic checklist status if LLM fails
      promptTrace = null;
    }
  }

  const checklistEvaluations: ChecklistItemEvaluation[] = input.checklistItems.map((item) => {
    const guidanceSources = guidanceByItem.get(item.id) ?? [];
    const aiItem = aiEvaluations.get(item.id);

    if (aiItem) {
      return {
        checklistItemId: item.id,
        title: item.title,
        criteria: item.criteria,
        status: mapAiChecklistStatus(aiItem.suggestedStatus),
        origin: 'AI_INTERPRETATION',
        explanation: aiItem.rationale,
        guidanceSources,
        documentSources: aiItem.evidence.map((ev) => ({
          sourceKind: 'SUPPLIER_DOCUMENT',
          sourceId: ev.documentId,
          title:
            input.activeDocuments.find((d) => d.id === ev.documentId)?.originalFilename ??
            ev.documentId,
          pageNumber: ev.page,
          excerpt: ev.excerpt,
        })),
      };
    }

    // Deterministic fallback when LLM is disabled or unavailable.
    // Confirm checklist criteria from extracted fields instead of marking every upload NEEDS_REVIEW.
    const matchingDocs = item.documentTypeCode
      ? input.activeDocuments.filter((d) => d.selectedDocumentTypeCode === item.documentTypeCode)
      : input.activeDocuments;
    const fallback = evaluateChecklistItemFallback({
      title: item.title,
      criteria: item.criteria,
      documentTypeCode: item.documentTypeCode,
      profile: input.profile,
      activeDocuments: input.activeDocuments,
      findings: deterministicFindings,
      referenceDate: input.referenceDate,
    });

    return {
      checklistItemId: item.id,
      title: item.title,
      criteria: item.criteria,
      status: fallback.status,
      origin: 'DETERMINISTIC_RULE',
      explanation: fallback.explanation,
      guidanceSources,
      documentSources: matchingDocs.map((d) => ({
        sourceKind: 'SUPPLIER_DOCUMENT',
        sourceId: d.id,
        title: d.originalFilename,
        pageNumber: 1,
        excerpt: `Uploaded as ${d.selectedDocumentTypeCode}`,
      })),
    };
  });

  const allStatuses = [
    ...deterministicFindings.map((f) => f.status),
    ...checklistEvaluations.map((c) => c.status),
  ];

  return {
    supplierId: input.supplierId,
    generatedAt: new Date().toISOString(),
    advisoryOnly: true,
    humanDecisionRequired: true,
    summary: {
      pass: allStatuses.filter((s) => s === 'PASS').length,
      fail: allStatuses.filter((s) => s === 'FAIL').length,
      needsReview: allStatuses.filter((s) => s === 'NEEDS_REVIEW').length,
      missing: allStatuses.filter((s) => s === 'MISSING').length,
      notApplicable: allStatuses.filter((s) => s === 'NOT_APPLICABLE').length,
      deterministicFindings:
        deterministicFindings.length +
        checklistEvaluations.filter((c) => c.origin === 'DETERMINISTIC_RULE').length,
      aiInterpretations: checklistEvaluations.filter((c) => c.origin === 'AI_INTERPRETATION')
        .length,
    },
    deterministicFindings,
    checklistEvaluations,
    promptTrace,
  };
}

/**
 * Loads supplier packet + extractions + checklist from PostgreSQL and builds
 * the structured US-05 verification report for a reviewer.
 */
export async function generateSupplierVerificationReportForReviewer(
  user: AuthUser,
  supplierId: string,
  deps: VerificationEngineDependencies = {},
): Promise<SupplierVerificationReport> {
  assertCanReview(user);
  await getSupplierForAccess(supplierId);

  const [supplier, documentTypes, checklistItems] = await Promise.all([
    prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
      include: {
        documents: {
          where: { status: DocumentStatus.ACTIVE },
          include: {
            documentType: true,
            extraction: {
              include: { fields: true },
            },
          },
        },
      },
    }),
    prisma.documentType.findMany({
      where: { active: true },
      select: { id: true, code: true, required: true },
    }),
    prisma.checklistItem.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);

  const docTypeCodeById = new Map(documentTypes.map((t) => [t.id, t.code]));
  const requiredTypes = documentTypes.filter((t) => t.required);
  const startedAt = Date.now();

  const report = await buildSupplierVerificationReport(
    {
      supplierId: supplier.id,
      profile: {
        legalName: supplier.legalName,
        tradingName: supplier.tradingName,
        registrationNumber: supplier.registrationNumber,
      },
      requiredDocumentTypeCodes: requiredTypes.map((t) => t.code),
      activeDocuments: supplier.documents.map((doc) => ({
        id: doc.id,
        originalFilename: doc.originalFilename,
        selectedDocumentTypeCode: doc.documentType.code,
        detectedDocumentType: doc.extraction?.detectedDocumentType ?? null,
        extractionCompleted: doc.extraction?.status === 'COMPLETED',
        fields: (doc.extraction?.fields ?? []).map((f) => ({
          fieldKey: f.fieldKey,
          status: f.status,
          value: f.value,
          normalizedValue: f.normalizedValue,
          pageNumber: f.pageNumber,
          evidenceExcerpt: f.evidenceExcerpt,
          ambiguityReason: f.ambiguityReason,
        })),
      })),
      checklistItems: checklistItems.map((item) => ({
        id: item.id,
        title: item.title,
        criteria: item.description ?? item.title,
        documentTypeCode: item.documentTypeId ? (docTypeCodeById.get(item.documentTypeId) ?? null) : null,
      })),
    },
    deps,
  );

  await recordAiExecution({
    supplierId: supplier.id,
    actorId: user.id,
    operationType: 'checklist_verification',
    modelProvider: report.promptTrace?.provider ?? 'deterministic',
    modelName: report.promptTrace?.model ?? 'rule_based',
    modelConfig: report.promptTrace
      ? { ...report.promptTrace.modelConfig }
      : { llmEnabled: Boolean(deps.llmService) },
    promptId: report.promptTrace?.promptId ?? null,
    promptVersion: report.promptTrace?.promptVersion ?? null,
    retrievedSources: [
      ...report.deterministicFindings.flatMap((finding) =>
        finding.sources.map((source) => ({
          sourceId: source.sourceId,
          title: source.title,
          version: source.version,
          pageNumber: source.pageNumber,
        })),
      ),
      ...report.checklistEvaluations.flatMap((item) =>
        [...item.documentSources, ...item.guidanceSources].map((source) => ({
          sourceId: source.sourceId,
          title: source.title,
          version: source.version,
          pageNumber: source.pageNumber,
        })),
      ),
    ],
    status: report.promptTrace ? AiExecutionStatus.COMPLETED : AiExecutionStatus.FALLBACK,
    durationMs: Date.now() - startedAt,
  });

  return report;
}
