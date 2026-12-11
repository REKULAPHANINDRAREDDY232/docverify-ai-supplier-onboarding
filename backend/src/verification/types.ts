import type { PromptExecutionTrace } from '../prompts/types';

export type VerificationStatus = 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'MISSING' | 'NOT_APPLICABLE';

export type FindingOrigin = 'DETERMINISTIC_RULE' | 'AI_INTERPRETATION';

export interface VerificationSourceRef {
  sourceKind: 'SUPPLIER_DOCUMENT' | 'CHECKLIST_GUIDANCE';
  sourceId: string;
  title: string;
  version?: string | null;
  pageNumber: number | null;
  excerpt: string | null;
}

export interface DiscrepancyDetail {
  field: string;
  expected: string | null;
  actual: string | null;
  documentId: string | null;
  pageNumber: number | null;
}

export interface VerificationFinding {
  findingId: string;
  code: string;
  title: string;
  status: VerificationStatus;
  origin: FindingOrigin;
  explanation: string;
  discrepancies: DiscrepancyDetail[];
  sources: VerificationSourceRef[];
}

export interface ChecklistItemEvaluation {
  checklistItemId: string;
  title: string;
  criteria: string;
  status: VerificationStatus;
  origin: FindingOrigin;
  explanation: string;
  guidanceSources: VerificationSourceRef[];
  documentSources: VerificationSourceRef[];
}

export interface SupplierVerificationReport {
  supplierId: string;
  generatedAt: string;
  advisoryOnly: true;
  humanDecisionRequired: true;
  summary: {
    pass: number;
    fail: number;
    needsReview: number;
    missing: number;
    notApplicable: number;
    deterministicFindings: number;
    aiInterpretations: number;
  };
  deterministicFindings: VerificationFinding[];
  checklistEvaluations: ChecklistItemEvaluation[];
  promptTrace: PromptExecutionTrace | null;
}
