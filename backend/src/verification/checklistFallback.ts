import { ExtractedFieldKey, ExtractedFieldStatus } from '@prisma/client';
import {
  normalizeCompanyName,
  normalizeRegistrationNumber,
  type DeterministicDocumentInput,
} from './deterministicRules';
import type { VerificationFinding, VerificationStatus } from './types';

export interface ChecklistFallbackInput {
  title: string;
  criteria: string;
  documentTypeCode?: string | null;
  profile: {
    legalName: string;
    registrationNumber: string | null;
  };
  activeDocuments: DeterministicDocumentInput[];
  findings: VerificationFinding[];
  referenceDate?: Date;
}

export interface ChecklistFallbackResult {
  status: VerificationStatus;
  explanation: string;
}

export function evaluateChecklistItemFallback(
  input: ChecklistFallbackInput,
): ChecklistFallbackResult {
  const matchingDocs = input.documentTypeCode
    ? input.activeDocuments.filter((doc) => doc.selectedDocumentTypeCode === input.documentTypeCode)
    : input.activeDocuments;

  if (matchingDocs.length === 0) {
    return {
      status: 'MISSING',
      explanation: 'No supporting document uploaded for this checklist item.',
    };
  }

  const title = input.title.toLowerCase();
  const criteria = input.criteria.toLowerCase();
  if (includesAny(title, ['bank account', 'account details']) || includesAny(criteria, ['account holder'])) {
    return evaluateBankComplete(input, matchingDocs);
  }
  if (includesAny(title, ['currently effective', 'insurance cover']) || includesAny(criteria, ['insurance expiry'])) {
    return evaluateInsuranceEffective(input, matchingDocs);
  }
  if (includesAny(title, ['legal name', 'name match', 'matches registration'])) {
    return evaluateNameMatch(input, matchingDocs);
  }
  if (includesAny(title, ['attached', 'present', 'uploaded']) || includesAny(criteria, ['is present'])) {
    return evaluateAttached(input, matchingDocs);
  }

  return {
    status: 'NEEDS_REVIEW',
    explanation:
      'Supporting document uploaded; the checklist criterion could not be confirmed from deterministic evidence.',
  };
}

function evaluateAttached(
  input: ChecklistFallbackInput,
  matchingDocs: DeterministicDocumentInput[],
): ChecklistFallbackResult {
  if (input.documentTypeCode === 'BUSINESS_REGISTRATION') {
    const registration = fieldOnDocs(matchingDocs, ExtractedFieldKey.REGISTRATION_NUMBER);
    if (!isExtracted(registration)) {
      return {
        status: 'NEEDS_REVIEW',
        explanation: 'Registration document is present but required identifying fields are incomplete.',
      };
    }
    if (
      input.profile.registrationNumber &&
      normalizeRegistrationNumber(registration.value!) !==
        normalizeRegistrationNumber(input.profile.registrationNumber)
    ) {
      return {
        status: 'NEEDS_REVIEW',
        explanation: 'Registration document is present but the registration number does not match the profile.',
      };
    }
    const expiry = expiryStatus(matchingDocs, input.referenceDate);
    if (expiry === 'FAIL') {
      return {
        status: 'NEEDS_REVIEW',
        explanation: 'Registration document is present but expired.',
      };
    }
  }

  return {
    status: 'PASS',
    explanation: 'Required supporting document is present.',
  };
}

function evaluateNameMatch(
  input: ChecklistFallbackInput,
  matchingDocs: DeterministicDocumentInput[],
): ChecklistFallbackResult {
  const legalName = fieldOnDocs(matchingDocs, ExtractedFieldKey.LEGAL_COMPANY_NAME);
  if (!legalName || legalName.status !== ExtractedFieldStatus.EXTRACTED || !legalName.value) {
    return {
      status: 'NEEDS_REVIEW',
      explanation: 'Legal company name is missing, unreadable, or conflicting on the registration document.',
    };
  }
  if (normalizeCompanyName(legalName.value) !== normalizeCompanyName(input.profile.legalName)) {
    return {
      status: 'FAIL',
      explanation: 'Registration legal name does not match the supplier profile.',
    };
  }

  const relatedMismatch = input.activeDocuments.some((doc) =>
    doc.fields.some((field) => {
      if (
        field.fieldKey !== ExtractedFieldKey.LEGAL_COMPANY_NAME &&
        field.fieldKey !== ExtractedFieldKey.BANK_ACCOUNT_HOLDER
      ) {
        return false;
      }
      if (!field.value || field.status !== ExtractedFieldStatus.EXTRACTED) return false;
      const actual = normalizeCompanyName(field.value);
      const expected = normalizeCompanyName(input.profile.legalName);
      return actual !== expected && (actual.includes(expected) || expected.includes(actual) || sharesCompanyStem(actual, expected));
    }),
  );
  if (relatedMismatch) {
    return {
      status: 'FAIL',
      explanation: 'Names across the packet are inconsistent.',
    };
  }

  return {
    status: 'PASS',
    explanation: 'Legal name matches the registration document and supplier profile.',
  };
}

function evaluateBankComplete(
  input: ChecklistFallbackInput,
  matchingDocs: DeterministicDocumentInput[],
): ChecklistFallbackResult {
  const holder = fieldOnDocs(matchingDocs, ExtractedFieldKey.BANK_ACCOUNT_HOLDER);
  if (!holder || holder.status !== ExtractedFieldStatus.EXTRACTED || !holder.value) {
    return {
      status: 'NEEDS_REVIEW',
      explanation: 'Bank account holder is missing or unreadable.',
    };
  }
  const actual = normalizeCompanyName(holder.value);
  const expected = normalizeCompanyName(input.profile.legalName);
  if (actual === expected) {
    return {
      status: 'PASS',
      explanation: 'Bank account holder is readable and matches the legal name.',
    };
  }
  if (actual.includes(expected) || expected.includes(actual) || sharesCompanyStem(actual, expected)) {
    return {
      status: 'NEEDS_REVIEW',
      explanation: 'Account holder does not exactly match the legal name.',
    };
  }
  return {
    status: 'FAIL',
    explanation: 'Account holder does not match the supplier.',
  };
}

function evaluateInsuranceEffective(
  input: ChecklistFallbackInput,
  matchingDocs: DeterministicDocumentInput[],
): ChecklistFallbackResult {
  const expiry = fieldOnDocs(matchingDocs, ExtractedFieldKey.EXPIRY_DATE);
  if (!expiry || expiry.status === ExtractedFieldStatus.MISSING || !expiry.value) {
    return {
      status: 'MISSING',
      explanation: 'Insurance expiry date is missing.',
    };
  }
  if (
    expiry.status === ExtractedFieldStatus.AMBIGUOUS ||
    expiry.status === ExtractedFieldStatus.UNREADABLE ||
    !expiry.normalizedValue
  ) {
    return {
      status: 'NEEDS_REVIEW',
      explanation: 'Insurance expiry date is invalid or unreadable.',
    };
  }
  const todayIso = (input.referenceDate ?? new Date()).toISOString().slice(0, 10);
  if (expiry.normalizedValue < todayIso) {
    return {
      status: 'FAIL',
      explanation: `Insurance expired on ${expiry.normalizedValue}.`,
    };
  }
  return {
    status: 'PASS',
    explanation: 'Insurance expiry date is on or after the review date.',
  };
}

function expiryStatus(
  docs: DeterministicDocumentInput[],
  referenceDate?: Date,
): VerificationStatus | null {
  const expiry = fieldOnDocs(docs, ExtractedFieldKey.EXPIRY_DATE);
  if (!expiry?.normalizedValue) return null;
  const todayIso = (referenceDate ?? new Date()).toISOString().slice(0, 10);
  return expiry.normalizedValue < todayIso ? 'FAIL' : 'PASS';
}

function fieldOnDocs(docs: DeterministicDocumentInput[], fieldKey: ExtractedFieldKey) {
  for (const doc of docs) {
    const field = doc.fields.find((item) => item.fieldKey === fieldKey);
    if (field) return field;
  }
  return undefined;
}

function isExtracted(
  field: DeterministicDocumentInput['fields'][number] | undefined,
): field is DeterministicDocumentInput['fields'][number] {
  return Boolean(field && field.status === ExtractedFieldStatus.EXTRACTED && field.value);
}

function includesAny(text: string, needles: string[]): boolean {
  return needles.some((needle) => text.includes(needle));
}

function sharesCompanyStem(left: string, right: string): boolean {
  const leftTokens = new Set(left.split(' ').filter((token) => token.length > 2));
  const rightTokens = right.split(' ').filter((token) => token.length > 2);
  const overlap = rightTokens.filter((token) => leftTokens.has(token)).length;
  return overlap >= 2;
}
