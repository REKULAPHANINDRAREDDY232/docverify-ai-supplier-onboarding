import { env } from '../config/env';
import type {
  ChecklistStatus,
  ReviewDecision,
  SupplierStatus,
} from '../types/domain';
import { ApiError } from './client';
import type { DocumentTypeDto, SupplierDocumentDto, DocumentRequestDto } from './suppliers';

async function parseJson<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok || !body.success) {
    throw new ApiError(body?.error?.message ?? 'Request failed', response.status);
  }
  return body.data as T;
}

export interface ReviewerStats {
  submitted: number;
  inReview: number;
  needsInformation: number;
  approved: number;
  onHold: number;
}

export interface ReviewerSupplierListItem {
  id: string;
  companyName: string;
  legalName: string;
  tradingName: string | null;
  status: SupplierStatus;
  contactPerson: string;
  contactEmail: string;
  updatedAt: string;
  documents: SupplierDocumentDto[];
  _count: {
    documentRequests: number;
    reviewActions: number;
  };
}

export interface ChecklistItemDto {
  id: string;
  title: string;
  description: string | null;
  documentTypeId: string | null;
  isRequired: boolean;
  documentType: DocumentTypeDto | null;
}

export interface ChecklistCheckDto {
  id: string;
  supplierId: string;
  checklistItemId: string;
  status: ChecklistStatus;
  comment: string | null;
  checkedById: string;
  checkedAt: string;
  checklistItem: ChecklistItemDto;
  checkedBy: { id: string; name: string; email: string };
}

export interface ReviewActionDto {
  id: string;
  supplierId: string;
  reviewerId: string;
  decision: ReviewDecision;
  comment: string | null;
  createdAt: string;
  reviewer: { id: string; name: string; email: string };
}

export interface AuditLogDto {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actor: { id: string; name: string; email: string; role: string } | null;
}

export interface ReviewerSupplierDetail {
  supplier: {
    id: string;
    companyName: string;
    legalName: string;
    tradingName: string | null;
    registrationNumber: string | null;
    contactPerson: string;
    contactEmail: string;
    status: SupplierStatus;
    notes: string | null;
    updatedAt: string;
    contactUser: { id: string; name: string; email: string; role: string };
    documents: SupplierDocumentDto[];
    documentRequests: DocumentRequestDto[];
    reviewActions: ReviewActionDto[];
    checklistChecks: ChecklistCheckDto[];
  };
  checklistItems: ChecklistItemDto[];
  auditLogs: AuditLogDto[];
}

export async function fetchReviewerDashboard() {
  const response = await fetch(`${env.apiBaseUrl}/api/reviewer/dashboard`, {
    credentials: 'include',
  });
  return parseJson<{
    stats: ReviewerStats;
    recent: Array<{
      id: string;
      companyName: string;
      legalName: string;
      status: SupplierStatus;
      updatedAt: string;
      contactPerson: string;
    }>;
  }>(response);
}

export async function fetchReviewerSuppliers(params: {
  q?: string;
  status?: SupplierStatus | '';
}) {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  const response = await fetch(
    `${env.apiBaseUrl}/api/reviewer/suppliers?${search.toString()}`,
    { credentials: 'include' },
  );
  return parseJson<{ suppliers: ReviewerSupplierListItem[] }>(response);
}

export async function fetchReviewerSupplier(id: string) {
  const response = await fetch(`${env.apiBaseUrl}/api/reviewer/suppliers/${id}`, {
    credentials: 'include',
  });
  return parseJson<ReviewerSupplierDetail>(response);
}

export async function saveChecklistCheck(
  supplierId: string,
  itemId: string,
  payload: { status: ChecklistStatus; comment?: string },
) {
  const response = await fetch(
    `${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/checklist/${itemId}`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseJson<{ check: ChecklistCheckDto }>(response);
}

export async function submitReviewDecision(
  supplierId: string,
  payload: { decision: ReviewDecision; comment?: string },
) {
  const response = await fetch(
    `${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/decisions`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseJson<{ action: ReviewActionDto; supplier: { id: string; status: SupplierStatus } }>(
    response,
  );
}

export async function createReviewerDocumentRequest(
  supplierId: string,
  payload: { documentTypeId: string; message: string },
) {
  const response = await fetch(
    `${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/document-requests`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseJson<{ request: DocumentRequestDto; supplier: { id: string; status: SupplierStatus } }>(
    response,
  );
}

export async function correctSupplierDetails(
  supplierId: string,
  payload: Record<string, string | null>,
) {
  const response = await fetch(
    `${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/corrections`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseJson<{ supplier: ReviewerSupplierDetail['supplier'] }>(response);
}

export async function fetchDocumentBlob(documentId: string): Promise<Blob> {
  const response = await fetch(`${env.apiBaseUrl}/api/documents/${documentId}/download`, {
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError('Unable to download document', response.status);
  }
  return response.blob();
}

export type ExtractedFieldStatus = 'EXTRACTED' | 'MISSING' | 'UNREADABLE' | 'AMBIGUOUS';

export type ExtractedFieldKey =
  | 'LEGAL_COMPANY_NAME'
  | 'TRADING_NAME'
  | 'REGISTRATION_NUMBER'
  | 'ISSUE_DATE'
  | 'EXPIRY_DATE'
  | 'BANK_ACCOUNT_HOLDER'
  | 'INSURANCE_COVERAGE_AMOUNT';

export interface DocumentPageDto {
  id: string;
  pageNumber: number;
  rawText: string;
  normalizedText: string;
  extractionMethod: 'PDF_TEXT' | 'OCR' | 'HYBRID';
  ocrConfidence: number | null;
  isUnreadable: boolean;
}

export interface ExtractedFieldDto {
  id: string;
  fieldKey: ExtractedFieldKey;
  status: ExtractedFieldStatus;
  value: string | null;
  normalizedValue: string | null;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  ambiguityReason: string | null;
  candidates: Array<{
    value: string;
    normalizedValue: string | null;
    pageNumber: number;
    excerpt: string;
  }> | null;
}

export interface DocumentExtractionDto {
  id: string;
  supplierId: string;
  documentId: string;
  contentHash: string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  extractionMethod: 'PDF_TEXT' | 'OCR' | 'HYBRID' | null;
  detectedDocumentType:
    | 'BUSINESS_REGISTRATION'
    | 'BANK_CONFIRMATION'
    | 'INSURANCE_CERTIFICATE'
    | 'UNKNOWN';
  pageCount: number;
  rawText: string;
  normalizedText: string;
  warnings: string[] | null;
  errorMessage: string | null;
  extractedAt: string | null;
  document: SupplierDocumentDto;
  pages: DocumentPageDto[];
  fields: ExtractedFieldDto[];
}

export interface ProfileComparisonRowDto {
  fieldKey: ExtractedFieldKey;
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
}

export interface SupplierExtractionsResponse {
  supplierId: string;
  extractions: DocumentExtractionDto[];
  comparison: ProfileComparisonRowDto[];
}

export async function fetchSupplierExtractions(supplierId: string) {
  const response = await fetch(`${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/extractions`, {
    credentials: 'include',
  });
  return parseJson<SupplierExtractionsResponse>(response);
}

export async function triggerSupplierExtraction(supplierId: string, force = false) {
  const response = await fetch(`${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/extract`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force }),
  });
  return parseJson<{
    supplierId: string;
    totalActiveDocuments: number;
    processedCount: number;
    skippedCount: number;
    failedCount: number;
  }>(response);
}

export interface VerificationSourceRefDto {
  sourceKind: 'SUPPLIER_DOCUMENT' | 'CHECKLIST_GUIDANCE';
  sourceId: string;
  title: string;
  version?: string | null;
  pageNumber: number | null;
  excerpt: string | null;
}

export interface EvidenceLinkedReviewReportDto {
  supplierId: string;
  generatedAt: string;
  advisoryOnly: true;
  humanDecisionRequired: true;
  aiExplanation: {
    origin: 'AI_INTERPRETATION' | 'DETERMINISTIC_SUMMARY';
    summary: string;
    citations: VerificationSourceRefDto[];
    insufficientEvidence: boolean;
  };
  modelInfo: {
    provider: string;
    model: string;
    promptId: string;
    promptVersion: string;
    executedAt: string;
  } | null;
  summary: {
    pass: number;
    fail: number;
    needsReview: number;
    missing: number;
    notApplicable: number;
    deterministicFindings: number;
    aiInterpretations: number;
  };
  deterministicFindings: Array<{
    findingId: string;
    code: string;
    title: string;
    status: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'MISSING' | 'NOT_APPLICABLE';
    origin: 'DETERMINISTIC_RULE' | 'AI_INTERPRETATION';
    explanation: string;
    sources: VerificationSourceRefDto[];
  }>;
  checklistEvaluations: Array<{
    checklistItemId: string;
    title: string;
    criteria: string;
    status: 'PASS' | 'FAIL' | 'NEEDS_REVIEW' | 'MISSING' | 'NOT_APPLICABLE';
    origin: 'DETERMINISTIC_RULE' | 'AI_INTERPRETATION';
    explanation: string;
    guidanceSources: VerificationSourceRefDto[];
    documentSources: VerificationSourceRefDto[];
  }>;
  humanDecisionsCount: number;
}

export async function fetchSupplierReviewReport(supplierId: string) {
  const response = await fetch(
    `${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/review-report`,
    { credentials: 'include' },
  );
  return parseJson<{ report: EvidenceLinkedReviewReportDto }>(response);
}

export interface SupplierQaResponseDto {
  answer: string;
  grounded: boolean;
  citations: Array<{
    documentId: string;
    page: number | null;
    source: string;
    excerpt?: string;
  }>;
  insufficientEvidence: boolean;
  modelInfo: {
    provider: string;
    model: string;
    promptId: string;
    promptVersion: string;
    executedAt: string;
  } | null;
}

export async function askSupplierQuestion(
  supplierId: string,
  question: string,
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [],
) {
  const response = await fetch(`${env.apiBaseUrl}/api/reviewer/suppliers/${supplierId}/qa`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, conversationHistory }),
  });
  return parseJson<SupplierQaResponseDto>(response);
}
