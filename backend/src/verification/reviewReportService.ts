import { AiExecutionStatus, ExtractedFieldStatus } from '@prisma/client';
import { createDefaultLlmService, type LlmService } from '../llm/llmClient';
import { prisma } from '../lib/prisma';
import {
  executeVersionedPrompt,
  type PromptExecutionTrace,
  type PromptRegistry,
} from '../prompts';
import { assertCanReview, getSupplierForAccess } from '../services/accessControl';
import { recordAiExecution } from '../services/aiAuditService';
import { getSupplierExtractions } from '../services/extractionService';
import type { AuthUser } from '../types/auth';
import type {
  ChecklistItemEvaluation,
  SupplierVerificationReport,
  VerificationFinding,
  VerificationSourceRef,
} from './types';
import { generateSupplierVerificationReportForReviewer } from './verificationEngine';

export interface ExtractedFactRecord {
  factType: 'EXTRACTED_FACT';
  fieldKey: string;
  label: string;
  originalExtractedValue: string | null;
  normalizedValue: string | null;
  currentProfileValue: string | null;
  wasCorrectedByReviewer: boolean;
  status: ExtractedFieldStatus;
  isUncertainOrConflicting: boolean;
  ambiguityReason: string | null;
  sources: Array<{
    documentId: string;
    originalFilename: string;
    documentTypeCode: string;
    pageNumber: number | null;
    excerpt: string | null;
  }>;
}

export interface EvidenceLinkedReviewReport {
  supplierId: string;
  generatedAt: string;
  advisoryOnly: true;
  humanDecisionRequired: true;
  aiExplanation: {
    origin: 'AI_INTERPRETATION' | 'DETERMINISTIC_SUMMARY';
    summary: string;
    citations: VerificationSourceRef[];
    insufficientEvidence: boolean;
  };
  modelInfo: {
    provider: string;
    model: string;
    promptId: string;
    promptVersion: string;
    executedAt: string;
  } | null;
  summary: SupplierVerificationReport['summary'];
  extractedFacts: ExtractedFactRecord[];
  deterministicFindings: VerificationFinding[];
  checklistEvaluations: ChecklistItemEvaluation[];
  humanDecisionsCount: number;
}

interface LlmExplanationOutput {
  explanation: string;
  citations: Array<{ documentId: string; page: number | null; excerpt: string }>;
  insufficientEvidence: boolean;
  reviewerActionRequired: true;
}

export interface BuildReviewReportInput {
  supplierId: string;
  verificationReport: SupplierVerificationReport;
  comparisonRows: Array<{
    fieldKey: string;
    label: string;
    profileValue: string | null;
    status: ExtractedFieldStatus;
    extractedValue: string | null;
    normalizedValue: string | null;
    matchesProfile: boolean | null;
    sources: Array<{
      documentId: string;
      originalFilename: string;
      documentTypeCode: string;
      pageNumber: number | null;
      status: ExtractedFieldStatus;
      value: string | null;
      normalizedValue: string | null;
      evidenceExcerpt: string | null;
      ambiguityReason: string | null;
    }>;
  }>;
  humanDecisionsCount: number;
}

/**
 * Pure, testable US-06 report builder.
 * - Distinguishes EXTRACTED_FACT from DETERMINISTIC_RULE and AI_INTERPRETATION.
 * - Preserves original extracted values alongside reviewer-corrected profile values.
 * - Never hides uncertain/conflicting values.
 * - Strips any unsupported LLM citation not present in the verified input sources.
 * - Never approves, rejects, or modifies human reviewer decisions.
 */
export async function buildEvidenceLinkedReviewReport(
  input: BuildReviewReportInput,
  deps: { llmService?: LlmService | null; promptRegistry?: PromptRegistry } = {},
): Promise<EvidenceLinkedReviewReport> {
  const extractedFacts: ExtractedFactRecord[] = input.comparisonRows.map((row) => {
    const ambiguityReason =
      row.sources.find((s) => s.ambiguityReason)?.ambiguityReason ?? null;
    const isUncertainOrConflicting =
      row.status === ExtractedFieldStatus.AMBIGUOUS ||
      row.status === ExtractedFieldStatus.UNREADABLE ||
      row.matchesProfile === false;

    const wasCorrectedByReviewer = Boolean(
      row.profileValue &&
        row.extractedValue &&
        row.matchesProfile === false,
    );

    return {
      factType: 'EXTRACTED_FACT',
      fieldKey: row.fieldKey,
      label: row.label,
      originalExtractedValue: row.extractedValue,
      normalizedValue: row.normalizedValue,
      currentProfileValue: row.profileValue,
      wasCorrectedByReviewer,
      status: row.status,
      isUncertainOrConflicting,
      ambiguityReason,
      sources: row.sources.map((s) => ({
        documentId: s.documentId,
        originalFilename: s.originalFilename,
        documentTypeCode: s.documentTypeCode,
        pageNumber: s.pageNumber,
        excerpt: s.evidenceExcerpt,
      })),
    };
  });

  // Collect all verified source references so any LLM citation can be strictly validated
  const verifiedSources: VerificationSourceRef[] = [
    ...input.verificationReport.deterministicFindings.flatMap((f) => f.sources),
    ...input.verificationReport.checklistEvaluations.flatMap((c) => [
      ...c.documentSources,
      ...c.guidanceSources,
    ]),
  ];
  const verifiedSourceIds = new Set(verifiedSources.map((s) => s.sourceId));

  const deterministicSummary = [
    `Verification summary: ${input.verificationReport.summary.pass} PASS,`,
    `${input.verificationReport.summary.fail} FAIL,`,
    `${input.verificationReport.summary.needsReview} NEEDS_REVIEW,`,
    `${input.verificationReport.summary.missing} MISSING.`,
    'Human procurement reviewer approval is required for the final decision.',
  ].join(' ');

  let aiExplanation: EvidenceLinkedReviewReport['aiExplanation'] = {
    origin: 'DETERMINISTIC_SUMMARY',
    summary: deterministicSummary,
    citations: verifiedSources.slice(0, 6),
    insufficientEvidence: verifiedSources.length === 0,
  };

  let trace: PromptExecutionTrace | null = input.verificationReport.promptTrace;
  const llmService = deps.llmService !== undefined ? deps.llmService : createDefaultLlmService();

  if (llmService && verifiedSources.length > 0) {
    try {
      const result = await executeVersionedPrompt<
        {
          supplierId: string;
          findingSummary: string;
          citations: Array<{ documentId: string; page: number | null; excerpt: string }>;
        },
        LlmExplanationOutput
      >(
        llmService,
        'evidence_explanation',
        {
          supplierId: input.supplierId,
          findingSummary: deterministicSummary,
          citations: verifiedSources
            .filter((s) => Boolean(s.excerpt))
            .slice(0, 10)
            .map((s) => ({
              documentId: s.sourceId,
              page: s.pageNumber,
              excerpt: s.excerpt ?? s.title,
            })),
        },
        { registry: deps.promptRegistry },
      );

      // Strictly filter out any unsupported/hallucinated citation not in verifiedSourceIds
      const groundedCitations: VerificationSourceRef[] = result.data.citations
        .filter((c) => verifiedSourceIds.has(c.documentId))
        .map((c) => {
          const match = verifiedSources.find((s) => s.sourceId === c.documentId)!;
          return {
            sourceKind: match.sourceKind,
            sourceId: match.sourceId,
            title: match.title,
            version: match.version ?? null,
            pageNumber: c.page ?? match.pageNumber,
            excerpt: c.excerpt,
          };
        });

      aiExplanation = {
        origin: 'AI_INTERPRETATION',
        summary: result.data.explanation,
        citations: groundedCitations,
        insufficientEvidence: result.data.insufficientEvidence || groundedCitations.length === 0,
      };
      trace = result.trace;
    } catch {
      // Keep deterministic summary fallback if LLM fails
    }
  }

  return {
    supplierId: input.supplierId,
    generatedAt: new Date().toISOString(),
    advisoryOnly: true,
    humanDecisionRequired: true,
    aiExplanation,
    modelInfo: trace
      ? {
          provider: trace.provider,
          model: trace.model,
          promptId: trace.promptId,
          promptVersion: trace.promptVersion,
          executedAt: trace.executedAt,
        }
      : null,
    summary: input.verificationReport.summary,
    extractedFacts,
    deterministicFindings: input.verificationReport.deterministicFindings,
    checklistEvaluations: input.verificationReport.checklistEvaluations,
    humanDecisionsCount: input.humanDecisionsCount,
  };
}

/**
 * Loads extraction comparison, US-05 verification report, and read-only decision count
 * to produce the US-06 evidence-linked AI review report.
 */
export async function getEvidenceLinkedReviewReportForReviewer(
  user: AuthUser,
  supplierId: string,
): Promise<EvidenceLinkedReviewReport> {
  assertCanReview(user);
  await getSupplierForAccess(supplierId);

  const startedAt = Date.now();
  const [extractionsData, verificationReport, humanDecisionsCount] = await Promise.all([
    getSupplierExtractions(user, supplierId),
    generateSupplierVerificationReportForReviewer(user, supplierId),
    prisma.reviewAction.count({ where: { supplierId } }),
  ]);

  const report = await buildEvidenceLinkedReviewReport({
    supplierId,
    verificationReport,
    comparisonRows: extractionsData.comparison,
    humanDecisionsCount,
  });

  await recordAiExecution({
    supplierId,
    actorId: user.id,
    operationType: 'evidence_explanation',
    modelProvider: report.modelInfo?.provider ?? 'deterministic',
    modelName: report.modelInfo?.model ?? 'rule_based',
    promptId: report.modelInfo?.promptId ?? null,
    promptVersion: report.modelInfo?.promptVersion ?? null,
    retrievedSources: report.aiExplanation.citations.map((citation) => ({
      sourceId: citation.sourceId,
      title: citation.title,
      version: citation.version,
      pageNumber: citation.pageNumber,
    })),
    status: report.modelInfo ? AiExecutionStatus.COMPLETED : AiExecutionStatus.FALLBACK,
    durationMs: Date.now() - startedAt,
  });

  return report;
}
