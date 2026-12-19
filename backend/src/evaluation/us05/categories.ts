export const US05_VERIFICATION_STATUSES = [
  'PASS',
  'FAIL',
  'NEEDS_REVIEW',
  'MISSING',
  'NOT_APPLICABLE',
] as const;

export type Us05VerificationStatus = (typeof US05_VERIFICATION_STATUSES)[number];

export const US05_ISSUE_STATUSES: ReadonlySet<Us05VerificationStatus> = new Set([
  'FAIL',
  'NEEDS_REVIEW',
  'MISSING',
]);

export const US05_CATEGORIES = [
  'required_document_presence',
  'company_name_consistency',
  'registration_number_consistency',
  'insurance_expiry_validation',
  'document_type_mismatch',
  'checklist_requirement_matching',
  'missing_and_ambiguous_evidence',
] as const;

export type Us05Category = (typeof US05_CATEGORIES)[number];

export const FINDING_CATEGORY_BY_ID: Record<string, Us05Category> = {
  'rule.required_documents': 'required_document_presence',
  'rule.legal_name_consistency': 'company_name_consistency',
  'rule.registration_number_consistency': 'registration_number_consistency',
  'rule.document_validity_dates': 'insurance_expiry_validation',
  'rule.document_type_match': 'document_type_mismatch',
};

export function isUs05Status(value: string): value is Us05VerificationStatus {
  return (US05_VERIFICATION_STATUSES as readonly string[]).includes(value);
}

export function isIssueStatus(status: Us05VerificationStatus): boolean {
  return US05_ISSUE_STATUSES.has(status);
}

export function isAmbiguousOrMissingStatus(status: Us05VerificationStatus): boolean {
  return status === 'NEEDS_REVIEW' || status === 'MISSING';
}
