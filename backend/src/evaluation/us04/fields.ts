export const US04_FIELD_KEYS = [
  'LEGAL_COMPANY_NAME',
  'TRADING_NAME',
  'REGISTRATION_NUMBER',
  'ISSUE_DATE',
  'EXPIRY_DATE',
  'BANK_ACCOUNT_HOLDER',
  'INSURANCE_COVERAGE_AMOUNT',
] as const;

export type Us04FieldKey = (typeof US04_FIELD_KEYS)[number];

export const US04_CLASSIFICATION_TYPES = [
  'BUSINESS_REGISTRATION',
  'BANK_CONFIRMATION',
  'INSURANCE_CERTIFICATE',
] as const;

export type Us04ClassificationType = (typeof US04_CLASSIFICATION_TYPES)[number];

export const US04_FIELD_STATUSES = ['EXTRACTED', 'MISSING', 'UNREADABLE', 'AMBIGUOUS'] as const;

export type Us04FieldStatus = (typeof US04_FIELD_STATUSES)[number];

export const UNCERTAINTY_STATUSES: ReadonlySet<Us04FieldStatus> = new Set([
  'UNREADABLE',
  'AMBIGUOUS',
]);

export function isUs04FieldKey(value: string): value is Us04FieldKey {
  return (US04_FIELD_KEYS as readonly string[]).includes(value);
}

export function isUs04FieldStatus(value: string): value is Us04FieldStatus {
  return (US04_FIELD_STATUSES as readonly string[]).includes(value);
}

export function isUncertaintyStatus(status: Us04FieldStatus): boolean {
  return UNCERTAINTY_STATUSES.has(status);
}
