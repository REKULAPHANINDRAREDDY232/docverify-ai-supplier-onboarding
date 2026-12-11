import {
  DetectedDocumentType,
  ExtractedFieldKey,
  ExtractedFieldStatus,
} from '@prisma/client';
import {
  isValueUnreadable,
  normalizeCurrencyAmount,
  normalizeDateValue,
} from './normalize';

export interface PageTextInput {
  pageNumber: number;
  rawText: string;
  normalizedText: string;
  isUnreadable: boolean;
}

export interface FieldCandidate {
  value: string;
  normalizedValue: string | null;
  pageNumber: number;
  excerpt: string;
}

export interface ExtractedFieldResult {
  fieldKey: ExtractedFieldKey;
  status: ExtractedFieldStatus;
  value: string | null;
  normalizedValue: string | null;
  pageNumber: number | null;
  evidenceExcerpt: string | null;
  ambiguityReason: string | null;
  candidates: FieldCandidate[] | null;
}

interface FieldPatternSpec {
  key: ExtractedFieldKey;
  patterns: RegExp[];
  normalizer?: (value: string) => string | null;
  applicableTypes?: DetectedDocumentType[];
}

const DATE_CAPTURE =
  '(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{4}|\\d{1,2}(?:st|nd|rd|th)?\\s+[A-Za-z]{3,9},?\\s+\\d{4}|[A-Za-z]{3,9}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})';

const AMOUNT_CAPTURE =
  '((?:USD|EUR|GBP|AUD|CAD|SGD|INR|\\$|€|£)\\s*[0-9]{1,3}(?:,[0-9]{3})+(?:\\.[0-9]{1,2})?|(?:USD|EUR|GBP|AUD|CAD|SGD|INR|\\$|€|£)\\s*[0-9]+(?:\\.[0-9]{1,2})?|[0-9]{1,3}(?:,[0-9]{3})+(?:\\.[0-9]{1,2})?\\s*(?:USD|EUR|GBP|AUD|CAD|SGD|INR))';

const FIELD_SPECS: FieldPatternSpec[] = [
  {
    key: ExtractedFieldKey.LEGAL_COMPANY_NAME,
    patterns: [
      /^(?:legal\s+(?:company\s+|entity\s+)?name|registered\s+(?:company\s+|entity\s+)?name|company\s+name|name\s+of\s+(?:the\s+)?company|insured\s+(?:entity|party|company)|policyholder)\s*[:\-–]\s*(.+)$/i,
    ],
  },
  {
    key: ExtractedFieldKey.TRADING_NAME,
    patterns: [
      /^(?:trading\s+(?:as|name)|doing\s+business\s+as|d\/b\/a|dba|business\s+name)\s*[:\-–]\s*(.+)$/i,
    ],
  },
  {
    key: ExtractedFieldKey.REGISTRATION_NUMBER,
    patterns: [
      /^(?:company\s+registration\s+(?:no\.?|number)|registration\s+(?:no\.?|number)|incorporation\s+(?:no\.?|number)|business\s+reg(?:istration)?\s*(?:no\.?|number)|company\s+(?:no\.?|number)|reg\.?\s*no\.?)\s*[:\-–]\s*(.+)$/i,
    ],
  },
  {
    key: ExtractedFieldKey.ISSUE_DATE,
    patterns: [
      new RegExp(
        `^(?:date\\s+of\\s+(?:issue|incorporation|registration)|issue(?:d)?\\s+date|letter\\s+date|effective\\s+date|inception\\s+date|valid\\s+from)\\s*[:\\-–]\\s*${DATE_CAPTURE}$`,
        'i',
      ),
      new RegExp(
        `^(?:date\\s+of\\s+(?:issue|incorporation|registration)|issue(?:d)?\\s+date|effective\\s+date)\\s*[:\\-–]\\s*(.+)$`,
        'i',
      ),
    ],
    normalizer: normalizeDateValue,
  },
  {
    key: ExtractedFieldKey.EXPIRY_DATE,
    patterns: [
      new RegExp(
        `^(?:expir(?:y|ation)\\s+date|valid\\s+(?:until|through|to)|valid\\s+thru|validity\\s+date|renewal\\s+date|policy\\s+end\\s+date|expires\\s+on)\\s*[:\\-–]\\s*${DATE_CAPTURE}$`,
        'i',
      ),
      new RegExp(
        `^(?:expir(?:y|ation)\\s+date|valid\\s+(?:until|through|to)|validity\\s+date)\\s*[:\\-–]\\s*(.+)$`,
        'i',
      ),
    ],
    normalizer: normalizeDateValue,
  },
  {
    key: ExtractedFieldKey.BANK_ACCOUNT_HOLDER,
    patterns: [
      /^(?:(?:bank\s+)?account\s+holder(?:\s+name)?|account\s+name|beneficiary\s+name|name\s+of\s+account\s+holder)\s*[:\-–]\s*(.+)$/i,
    ],
  },
  {
    key: ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT,
    patterns: [
      new RegExp(
        `^(?:(?:insurance\\s+)?coverage\\s+(?:amount|limit)|limit\\s+of\\s+(?:indemnity|liability)|sum\\s+insured|insured\\s+amount|policy\\s+limit)\\s*[:\\-–]\\s*${AMOUNT_CAPTURE}`,
        'i',
      ),
      /^(?:(?:insurance\s+)?coverage\s+(?:amount|limit)|limit\s+of\s+(?:indemnity|liability)|sum\s+insured|policy\s+limit)\s*[:\-–]\s*(.+)$/i,
    ],
    normalizer: normalizeCurrencyAmount,
  },
];

function canonicalComparisonKey(value: string, normalizedValue: string | null): string {
  return (normalizedValue ?? value).toLowerCase().replace(/\s+/g, ' ').trim();
}

function cleanExtractedValue(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(/^[:"'\s]+|[;\s]+$/g, '');
}

/**
 * Extracts structured supplier onboarding fields from normalized page text.
 *
 * Guarantees:
 * - Never invents missing values.
 * - Never treats unreadable or redacted values as confirmed.
 * - Flags conflicting multi-value extractions as AMBIGUOUS with all candidates preserved.
 * - Links every extracted or ambiguous value to its 1-indexed page number and verbatim excerpt.
 */
export function extractFieldsFromPages(
  pages: PageTextInput[],
  _detectedType: DetectedDocumentType,
): ExtractedFieldResult[] {
  const allUnreadable = pages.length === 0 || pages.every((page) => page.isUnreadable);

  return FIELD_SPECS.map((spec) => {
    if (allUnreadable) {
      return {
        fieldKey: spec.key,
        status: ExtractedFieldStatus.UNREADABLE,
        value: null,
        normalizedValue: null,
        pageNumber: pages[0]?.pageNumber ?? null,
        evidenceExcerpt: null,
        ambiguityReason: 'Document text could not be reliably read',
        candidates: null,
      };
    }

    const candidates: FieldCandidate[] = [];
    const unreadableHits: Array<{ pageNumber: number; excerpt: string }> = [];

    for (const page of pages) {
      if (page.isUnreadable || !page.normalizedText) {
        continue;
      }

      const lines = page.normalizedText.split('\n');
      for (const line of lines) {
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;

        let matchedValue: string | null = null;
        for (const pattern of spec.patterns) {
          const match = pattern.exec(trimmedLine);
          if (match && match[1]) {
            matchedValue = cleanExtractedValue(match[1]);
            break;
          }
        }

        if (!matchedValue) continue;

        if (isValueUnreadable(matchedValue)) {
          unreadableHits.push({
            pageNumber: page.pageNumber,
            excerpt: trimmedLine.slice(0, 240),
          });
          continue;
        }

        const normalizedValue = spec.normalizer ? spec.normalizer(matchedValue) : null;

        // For date/currency fields, if the raw value has no recognizable digits at all,
        // treat as unreadable rather than confirming garbage text.
        if (
          (spec.key === ExtractedFieldKey.ISSUE_DATE ||
            spec.key === ExtractedFieldKey.EXPIRY_DATE ||
            spec.key === ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT) &&
          !/\d/.test(matchedValue)
        ) {
          unreadableHits.push({
            pageNumber: page.pageNumber,
            excerpt: trimmedLine.slice(0, 240),
          });
          continue;
        }

        candidates.push({
          value: matchedValue,
          normalizedValue,
          pageNumber: page.pageNumber,
          excerpt: trimmedLine.slice(0, 240),
        });
      }
    }

    if (candidates.length === 0) {
      if (unreadableHits.length > 0) {
        return {
          fieldKey: spec.key,
          status: ExtractedFieldStatus.UNREADABLE,
          value: null,
          normalizedValue: null,
          pageNumber: unreadableHits[0].pageNumber,
          evidenceExcerpt: unreadableHits[0].excerpt,
          ambiguityReason: 'Field label was found, but the extracted value is unreadable or redacted',
          candidates: null,
        };
      }

      return {
        fieldKey: spec.key,
        status: ExtractedFieldStatus.MISSING,
        value: null,
        normalizedValue: null,
        pageNumber: null,
        evidenceExcerpt: null,
        ambiguityReason: null,
        candidates: null,
      };
    }

    // Deduplicate identical candidates (same normalized/canonical value)
    const uniqueByCanonical = new Map<string, FieldCandidate>();
    for (const candidate of candidates) {
      const key = canonicalComparisonKey(candidate.value, candidate.normalizedValue);
      if (!uniqueByCanonical.has(key)) {
        uniqueByCanonical.set(key, candidate);
      }
    }

    const uniqueCandidates = Array.from(uniqueByCanonical.values());

    if (uniqueCandidates.length > 1) {
      return {
        fieldKey: spec.key,
        status: ExtractedFieldStatus.AMBIGUOUS,
        value: null,
        normalizedValue: null,
        pageNumber: uniqueCandidates[0].pageNumber,
        evidenceExcerpt: uniqueCandidates[0].excerpt,
        ambiguityReason: `Found ${uniqueCandidates.length} conflicting values across the document`,
        candidates: uniqueCandidates,
      };
    }

    const single = uniqueCandidates[0];

    // If a date field used a numeric slash format like 03/04/2026 where day/month are ambiguous
    if (
      (spec.key === ExtractedFieldKey.ISSUE_DATE ||
        spec.key === ExtractedFieldKey.EXPIRY_DATE) &&
      single.normalizedValue === null &&
      /^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(single.value)
    ) {
      return {
        fieldKey: spec.key,
        status: ExtractedFieldStatus.AMBIGUOUS,
        value: single.value,
        normalizedValue: null,
        pageNumber: single.pageNumber,
        evidenceExcerpt: single.excerpt,
        ambiguityReason: 'Ambiguous numeric date format (DD/MM vs MM/DD)',
        candidates: [single],
      };
    }

    return {
      fieldKey: spec.key,
      status: ExtractedFieldStatus.EXTRACTED,
      value: single.value,
      normalizedValue: single.normalizedValue,
      pageNumber: single.pageNumber,
      evidenceExcerpt: single.excerpt,
      ambiguityReason: null,
      candidates: null,
    };
  });
}
