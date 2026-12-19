import { normalizeCurrencyAmount, normalizeDateValue } from '../../extraction/normalize';
import {
  normalizeCompanyName,
  normalizeRegistrationNumber,
} from '../../verification/deterministicRules';
import type { Us04FieldKey } from './fields';

const NAME_FIELDS: ReadonlySet<Us04FieldKey> = new Set([
  'LEGAL_COMPANY_NAME',
  'TRADING_NAME',
  'BANK_ACCOUNT_HOLDER',
]);

const DATE_FIELDS: ReadonlySet<Us04FieldKey> = new Set(['ISSUE_DATE', 'EXPIRY_DATE']);

export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Applies only field-specific normalizations that are justified for comparison.
 * Invalid dates and unparseable amounts keep a whitespace-collapsed raw value
 * so gold labels such as `2026-99-99` can still be compared without inventing a date.
 */
export function comparisonValue(
  fieldKey: Us04FieldKey,
  value: string | null,
  normalizedValue: string | null,
): string | null {
  const raw = firstNonEmpty(normalizedValue, value);
  if (raw == null) {
    return null;
  }

  if (DATE_FIELDS.has(fieldKey)) {
    const fromRaw = value ? normalizeDateValue(value) : null;
    const fromNormalized = normalizedValue ? normalizeDateValue(normalizedValue) : null;
    return fromRaw ?? fromNormalized ?? collapseWhitespace(raw).toLowerCase();
  }

  if (fieldKey === 'INSURANCE_COVERAGE_AMOUNT') {
    const fromRaw = value ? normalizeCurrencyAmount(value) : null;
    const fromNormalized = normalizedValue ? normalizeCurrencyAmount(normalizedValue) : null;
    return fromRaw ?? fromNormalized ?? collapseWhitespace(raw).toLowerCase();
  }

  if (fieldKey === 'REGISTRATION_NUMBER') {
    return normalizeRegistrationNumber(raw);
  }

  if (NAME_FIELDS.has(fieldKey)) {
    return normalizeCompanyName(raw);
  }

  return collapseWhitespace(raw).toLowerCase();
}

export function valuesMatchExactly(
  fieldKey: Us04FieldKey,
  leftValue: string | null,
  leftNormalized: string | null,
  rightValue: string | null,
  rightNormalized: string | null,
): boolean {
  const left = comparisonValue(fieldKey, leftValue, leftNormalized);
  const right = comparisonValue(fieldKey, rightValue, rightNormalized);
  return left != null && right != null && left === right;
}

export function valuesArePartiallyRelated(
  fieldKey: Us04FieldKey,
  leftValue: string | null,
  leftNormalized: string | null,
  rightValue: string | null,
  rightNormalized: string | null,
): boolean {
  const left = comparisonValue(fieldKey, leftValue, leftNormalized);
  const right = comparisonValue(fieldKey, rightValue, rightNormalized);
  if (left == null || right == null || left === right) {
    return false;
  }
  return left.includes(right) || right.includes(left);
}

export function normalizeCandidateSet(
  fieldKey: Us04FieldKey,
  candidates: string[] | null | undefined,
): string[] {
  if (!candidates || candidates.length === 0) {
    return [];
  }

  const unique = new Set<string>();
  for (const candidate of candidates) {
    const normalized = comparisonValue(fieldKey, candidate, null);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return Array.from(unique).sort();
}

export function candidateSetsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((value, index) => value === right[index]);
}

export function candidateSetsOverlap(left: string[], right: string[]): boolean {
  const rightSet = new Set(right);
  return left.some((value) => rightSet.has(value));
}

function firstNonEmpty(primary: string | null, fallback: string | null): string | null {
  if (primary != null && primary.trim() !== '') {
    return primary.trim();
  }
  if (fallback != null && fallback.trim() !== '') {
    return fallback.trim();
  }
  return null;
}
