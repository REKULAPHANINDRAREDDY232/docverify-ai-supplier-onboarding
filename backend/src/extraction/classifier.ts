import { DetectedDocumentType } from '@prisma/client';

export interface DocumentClassificationResult {
  detectedType: DetectedDocumentType;
  matchedSignals: string[];
  isAmbiguous: boolean;
}

interface SignalRule {
  pattern: RegExp;
  label: string;
  weight: number;
}

const RULES: Record<Exclude<DetectedDocumentType, 'UNKNOWN'>, SignalRule[]> = {
  BUSINESS_REGISTRATION: [
    { pattern: /\bcertificate of incorporation\b/i, label: 'certificate of incorporation', weight: 3 },
    { pattern: /\bbusiness registration\b/i, label: 'business registration', weight: 3 },
    { pattern: /\bcompany registration\b/i, label: 'company registration', weight: 2 },
    { pattern: /\bregistrar of companies\b/i, label: 'registrar of companies', weight: 2 },
    { pattern: /\bcompanies house\b/i, label: 'companies house', weight: 2 },
    { pattern: /\bregistration number\b/i, label: 'registration number', weight: 1 },
    { pattern: /\bregistered office\b/i, label: 'registered office', weight: 1 },
    { pattern: /\blegal entity\b/i, label: 'legal entity', weight: 1 },
  ],
  BANK_CONFIRMATION: [
    { pattern: /\bbank confirmation\b/i, label: 'bank confirmation', weight: 3 },
    { pattern: /\baccount confirmation\b/i, label: 'account confirmation', weight: 3 },
    { pattern: /\baccount holder\b/i, label: 'account holder', weight: 2 },
    { pattern: /\biban\b/i, label: 'IBAN', weight: 2 },
    { pattern: /\bswift\b|\bbic\b/i, label: 'SWIFT/BIC', weight: 2 },
    { pattern: /\brouting number\b|\bsort code\b/i, label: 'routing/sort code', weight: 2 },
    { pattern: /\bbanking details\b/i, label: 'banking details', weight: 1 },
    { pattern: /\baccount number\b/i, label: 'account number', weight: 1 },
  ],
  INSURANCE_CERTIFICATE: [
    { pattern: /\bcertificate of insurance\b/i, label: 'certificate of insurance', weight: 3 },
    { pattern: /\binsurance certificate\b/i, label: 'insurance certificate', weight: 3 },
    { pattern: /\bpublic liability\b/i, label: 'public liability', weight: 2 },
    { pattern: /\bcommercial general liability\b/i, label: 'commercial general liability', weight: 2 },
    { pattern: /\blimit of indemnity\b|\bsum insured\b|\bcoverage amount\b/i, label: 'coverage limit', weight: 2 },
    { pattern: /\bpolicy number\b/i, label: 'policy number', weight: 2 },
    { pattern: /\binsurer\b|\bunderwriter\b/i, label: 'insurer', weight: 1 },
    { pattern: /\bpolicyholder\b|\binsured party\b/i, label: 'policyholder', weight: 1 },
  ],
};

/**
 * Classifies a supplier onboarding document from its normalized text into one of
 * the three supported onboarding document types, or UNKNOWN when unclear/ambiguous.
 */
export function identifyDocumentType(normalizedText: string): DocumentClassificationResult {
  if (!normalizedText.trim()) {
    return {
      detectedType: DetectedDocumentType.UNKNOWN,
      matchedSignals: [],
      isAmbiguous: false,
    };
  }

  const scores = (
    Object.keys(RULES) as Array<Exclude<DetectedDocumentType, 'UNKNOWN'>>
  ).map((type) => {
    const matched: string[] = [];
    let score = 0;

    for (const rule of RULES[type]) {
      if (rule.pattern.test(normalizedText)) {
        score += rule.weight;
        matched.push(rule.label);
      }
    }

    return { type, score, matched };
  });

  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const runnerUp = scores[1];

  if (!top || top.score < 2) {
    return {
      detectedType: DetectedDocumentType.UNKNOWN,
      matchedSignals: top?.matched ?? [],
      isAmbiguous: false,
    };
  }

  // If two types score identically and strongly, do not guess.
  if (runnerUp && runnerUp.score >= 2 && runnerUp.score === top.score) {
    return {
      detectedType: DetectedDocumentType.UNKNOWN,
      matchedSignals: [...top.matched, ...runnerUp.matched],
      isAmbiguous: true,
    };
  }

  return {
    detectedType: top.type,
    matchedSignals: top.matched,
    isAmbiguous: false,
  };
}
