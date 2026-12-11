import { ExtractedFieldKey, ExtractedFieldStatus } from '@prisma/client';
import type {
  DiscrepancyDetail,
  VerificationFinding,
  VerificationSourceRef,
  VerificationStatus,
} from './types';

export interface DeterministicDocumentInput {
  id: string;
  originalFilename: string;
  selectedDocumentTypeCode: string;
  detectedDocumentType: string | null;
  extractionCompleted: boolean;
  fields: Array<{
    fieldKey: ExtractedFieldKey;
    status: ExtractedFieldStatus;
    value: string | null;
    normalizedValue: string | null;
    pageNumber: number | null;
    evidenceExcerpt: string | null;
    ambiguityReason: string | null;
  }>;
}

export interface DeterministicVerificationInput {
  supplierId: string;
  profile: {
    legalName: string;
    tradingName: string | null;
    registrationNumber: string | null;
  };
  requiredDocumentTypeCodes: string[];
  activeDocuments: DeterministicDocumentInput[];
  referenceDate?: Date;
}

/**
 * Normalizes a legal company name for deterministic comparison:
 * lowercases, strips punctuation, collapses whitespace, and standardizes common legal suffixes.
 */
export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.,&'’"-]/g, ' ')
    .replace(/\bprivate\s+limited\b/g, 'pvt ltd')
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bincorporated\b/g, 'inc')
    .replace(/\bcorporation\b/g, 'corp')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes a registration number by uppercasing and removing separators.
 */
export function normalizeRegistrationNumber(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function docSource(
  doc: DeterministicDocumentInput,
  pageNumber: number | null,
  excerpt: string | null,
): VerificationSourceRef {
  return {
    sourceKind: 'SUPPLIER_DOCUMENT',
    sourceId: doc.id,
    title: doc.originalFilename,
    pageNumber,
    excerpt,
  };
}

/**
 * Runs all deterministic verification rules for US-05:
 * 1. Required documents present
 * 2. Uploaded document type vs detected document type
 * 3. Legal company name consistency across profile & documents
 * 4. Registration number consistency across profile & documents
 * 5. Validity / expiry date check against referenceDate
 */
export function runDeterministicVerification(
  input: DeterministicVerificationInput,
): VerificationFinding[] {
  const findings: VerificationFinding[] = [];
  const todayIso = (input.referenceDate ?? new Date()).toISOString().slice(0, 10);

  // 1. Required documents presence
  const uploadedCodes = new Set(input.activeDocuments.map((d) => d.selectedDocumentTypeCode));
  const missingCodes = input.requiredDocumentTypeCodes.filter((code) => !uploadedCodes.has(code));

  findings.push({
    findingId: 'rule.required_documents',
    code: 'REQUIRED_DOCUMENTS_PRESENT',
    title: 'Required onboarding documents present',
    status: missingCodes.length === 0 ? 'PASS' : 'MISSING',
    origin: 'DETERMINISTIC_RULE',
    explanation:
      missingCodes.length === 0
        ? `All ${input.requiredDocumentTypeCodes.length} required document types have active uploads.`
        : `Missing required document type(s): ${missingCodes.join(', ')}.`,
    discrepancies: missingCodes.map((code) => ({
      field: 'requiredDocument',
      expected: code,
      actual: null,
      documentId: null,
      pageNumber: null,
    })),
    sources: input.activeDocuments.map((d) =>
      docSource(d, 1, `Uploaded as ${d.selectedDocumentTypeCode}`),
    ),
  });

  // 2. Document type match (selected vs detected)
  const typeDiscrepancies: DiscrepancyDetail[] = [];
  const typeSources: VerificationSourceRef[] = [];
  let hasUnknownType = false;

  for (const doc of input.activeDocuments) {
    if (!doc.extractionCompleted || !doc.detectedDocumentType) {
      hasUnknownType = true;
      typeSources.push(docSource(doc, null, 'Document has not been extracted yet'));
      continue;
    }
    typeSources.push(
      docSource(
        doc,
        1,
        `Selected: ${doc.selectedDocumentTypeCode} | Detected: ${doc.detectedDocumentType}`,
      ),
    );
    if (doc.detectedDocumentType === 'UNKNOWN') {
      hasUnknownType = true;
    } else if (doc.detectedDocumentType !== doc.selectedDocumentTypeCode) {
      typeDiscrepancies.push({
        field: 'documentType',
        expected: doc.selectedDocumentTypeCode,
        actual: doc.detectedDocumentType,
        documentId: doc.id,
        pageNumber: 1,
      });
    }
  }

  let typeStatus: VerificationStatus = 'PASS';
  if (input.activeDocuments.length === 0) {
    typeStatus = 'MISSING';
  } else if (typeDiscrepancies.length > 0) {
    typeStatus = 'FAIL';
  } else if (hasUnknownType) {
    typeStatus = 'NEEDS_REVIEW';
  }

  findings.push({
    findingId: 'rule.document_type_match',
    code: 'DOCUMENT_TYPE_MATCH',
    title: 'Uploaded document types match detected content',
    status: typeStatus,
    origin: 'DETERMINISTIC_RULE',
    explanation:
      typeStatus === 'PASS'
        ? 'Every extracted document matches its selected onboarding document type.'
        : typeStatus === 'FAIL'
          ? `Detected document type mismatch on ${typeDiscrepancies.length} document(s).`
          : typeStatus === 'MISSING'
            ? 'No active documents uploaded to verify document types.'
            : 'One or more documents could not be classified unambiguously and require human review.',
    discrepancies: typeDiscrepancies,
    sources: typeSources,
  });

  // 3. Legal company name consistency across profile & documents
  const expectedLegalNorm = normalizeCompanyName(input.profile.legalName);
  const nameDiscrepancies: DiscrepancyDetail[] = [];
  const nameSources: VerificationSourceRef[] = [];
  let nameNeedsReview = false;
  let extractedNameCount = 0;

  for (const doc of input.activeDocuments) {
    for (const field of doc.fields) {
      if (
        field.fieldKey !== ExtractedFieldKey.LEGAL_COMPANY_NAME &&
        field.fieldKey !== ExtractedFieldKey.BANK_ACCOUNT_HOLDER
      ) {
        continue;
      }
      if (field.status === ExtractedFieldStatus.MISSING) continue;

      nameSources.push(docSource(doc, field.pageNumber, field.evidenceExcerpt ?? field.value));

      if (
        field.status === ExtractedFieldStatus.AMBIGUOUS ||
        field.status === ExtractedFieldStatus.UNREADABLE ||
        !field.value
      ) {
        nameNeedsReview = true;
        continue;
      }

      extractedNameCount += 1;
      const actualNorm = normalizeCompanyName(field.value);
      if (actualNorm !== expectedLegalNorm) {
        // Partial overlap -> ambiguous / needs review; completely different -> FAIL
        if (actualNorm.includes(expectedLegalNorm) || expectedLegalNorm.includes(actualNorm)) {
          nameNeedsReview = true;
        }
        nameDiscrepancies.push({
          field: field.fieldKey,
          expected: input.profile.legalName,
          actual: field.value,
          documentId: doc.id,
          pageNumber: field.pageNumber,
        });
      }
    }
  }

  let nameStatus: VerificationStatus = 'PASS';
  if (extractedNameCount === 0 && !nameNeedsReview) {
    nameStatus = 'MISSING';
  } else if (nameDiscrepancies.length > 0 && !nameNeedsReview) {
    nameStatus = 'FAIL';
  } else if (nameNeedsReview) {
    nameStatus = 'NEEDS_REVIEW';
  }

  findings.push({
    findingId: 'rule.legal_name_consistency',
    code: 'LEGAL_NAME_CONSISTENCY',
    title: 'Legal company name consistency across documents',
    status: nameStatus,
    origin: 'DETERMINISTIC_RULE',
    explanation:
      nameStatus === 'PASS'
        ? `Extracted company names match "${input.profile.legalName}" after normalization.`
        : nameStatus === 'MISSING'
          ? 'No legal company name or bank account holder name was extracted from active documents.'
          : nameStatus === 'FAIL'
            ? `Found ${nameDiscrepancies.length} company name discrepancy(ies) compared to "${input.profile.legalName}".`
            : 'Company name matching is ambiguous or partially matched and requires human review.',
    discrepancies: nameDiscrepancies,
    sources: nameSources,
  });

  // 4. Registration number consistency
  const expectedRegNorm = input.profile.registrationNumber
    ? normalizeRegistrationNumber(input.profile.registrationNumber)
    : null;
  const regDiscrepancies: DiscrepancyDetail[] = [];
  const regSources: VerificationSourceRef[] = [];
  let regNeedsReview = false;
  const seenRegs = new Set<string>();

  for (const doc of input.activeDocuments) {
    for (const field of doc.fields) {
      if (field.fieldKey !== ExtractedFieldKey.REGISTRATION_NUMBER) continue;
      if (field.status === ExtractedFieldStatus.MISSING) continue;

      regSources.push(docSource(doc, field.pageNumber, field.evidenceExcerpt ?? field.value));

      if (
        field.status === ExtractedFieldStatus.AMBIGUOUS ||
        field.status === ExtractedFieldStatus.UNREADABLE ||
        !field.value
      ) {
        regNeedsReview = true;
        continue;
      }

      const norm = normalizeRegistrationNumber(field.value);
      seenRegs.add(norm);
      if (expectedRegNorm && norm !== expectedRegNorm) {
        regDiscrepancies.push({
          field: ExtractedFieldKey.REGISTRATION_NUMBER,
          expected: input.profile.registrationNumber,
          actual: field.value,
          documentId: doc.id,
          pageNumber: field.pageNumber,
        });
      }
    }
  }

  if (seenRegs.size > 1) {
    regDiscrepancies.push({
      field: ExtractedFieldKey.REGISTRATION_NUMBER,
      expected: input.profile.registrationNumber,
      actual: Array.from(seenRegs).join(' vs '),
      documentId: null,
      pageNumber: null,
    });
  }

  let regStatus: VerificationStatus = 'PASS';
  if (seenRegs.size === 0 && !regNeedsReview) {
    regStatus = 'MISSING';
  } else if (regDiscrepancies.length > 0) {
    regStatus = 'FAIL';
  } else if (regNeedsReview || !expectedRegNorm) {
    regStatus = 'NEEDS_REVIEW';
  }

  findings.push({
    findingId: 'rule.registration_number_consistency',
    code: 'REGISTRATION_NUMBER_CONSISTENCY',
    title: 'Registration number consistency across documents',
    status: regStatus,
    origin: 'DETERMINISTIC_RULE',
    explanation:
      regStatus === 'PASS'
        ? 'Extracted registration number(s) match the supplier profile after normalization.'
        : regStatus === 'MISSING'
          ? 'No registration number was extracted from active documents.'
          : regStatus === 'FAIL'
            ? 'Registration number mismatch detected between supplier profile and uploaded documents.'
            : 'Registration number is ambiguous or missing from supplier profile and requires review.',
    discrepancies: regDiscrepancies,
    sources: regSources,
  });

  // 5. Validity / expiry date check (deterministic date comparison)
  const expiryDiscrepancies: DiscrepancyDetail[] = [];
  const expirySources: VerificationSourceRef[] = [];
  let expiryNeedsReview = false;
  let validExpiryCount = 0;

  for (const doc of input.activeDocuments) {
    for (const field of doc.fields) {
      if (field.fieldKey !== ExtractedFieldKey.EXPIRY_DATE) continue;
      if (field.status === ExtractedFieldStatus.MISSING) continue;

      expirySources.push(docSource(doc, field.pageNumber, field.evidenceExcerpt ?? field.value));

      if (
        field.status === ExtractedFieldStatus.AMBIGUOUS ||
        field.status === ExtractedFieldStatus.UNREADABLE ||
        !field.normalizedValue
      ) {
        expiryNeedsReview = true;
        continue;
      }

      if (field.normalizedValue < todayIso) {
        expiryDiscrepancies.push({
          field: ExtractedFieldKey.EXPIRY_DATE,
          expected: `>= ${todayIso}`,
          actual: field.normalizedValue,
          documentId: doc.id,
          pageNumber: field.pageNumber,
        });
      } else {
        validExpiryCount += 1;
      }
    }
  }

  const hasTimeBoundDoc = input.activeDocuments.some(
    (d) => d.selectedDocumentTypeCode === 'INSURANCE_CERTIFICATE',
  );

  let expiryStatus: VerificationStatus = 'PASS';
  if (expiryDiscrepancies.length > 0) {
    expiryStatus = 'FAIL';
  } else if (expiryNeedsReview) {
    expiryStatus = 'NEEDS_REVIEW';
  } else if (validExpiryCount === 0) {
    expiryStatus = hasTimeBoundDoc ? 'MISSING' : 'NOT_APPLICABLE';
  }

  findings.push({
    findingId: 'rule.document_validity_dates',
    code: 'DOCUMENT_VALIDITY_DATES',
    title: 'Document expiry and validity dates',
    status: expiryStatus,
    origin: 'DETERMINISTIC_RULE',
    explanation:
      expiryStatus === 'PASS'
        ? `All extracted expiry dates are valid on or after ${todayIso}.`
        : expiryStatus === 'FAIL'
          ? `Detected ${expiryDiscrepancies.length} expired document(s) (before ${todayIso}).`
          : expiryStatus === 'MISSING'
            ? 'No expiry/validity date was found on time-bound documents (e.g. insurance certificate).'
            : expiryStatus === 'NOT_APPLICABLE'
              ? 'No time-bound documents with expiry dates were present.'
              : 'One or more expiry dates were ambiguous or unreadable and require human review.',
    discrepancies: expiryDiscrepancies,
    sources: expirySources,
  });

  return findings;
}
