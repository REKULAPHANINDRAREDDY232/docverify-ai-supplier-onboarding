const DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}\b/g;
const REG_PATTERN = /\bSYN-REG-[A-Z0-9-]+\b/gi;
const AMOUNT_PATTERN = /\b(?:USD|EUR|GBP)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?\b/gi;
const ISO_CERT_PATTERN = /\bISO[- ]?[A-Z0-9-]{3,}\b/gi;

export function extractAnswerClaims(answer: string): string[] {
  const claims = new Set<string>();
  for (const pattern of [DATE_PATTERN, REG_PATTERN, AMOUNT_PATTERN, ISO_CERT_PATTERN]) {
    for (const match of answer.match(pattern) ?? []) {
      claims.add(match.trim());
    }
  }
  return Array.from(claims);
}

export function evidenceContains(evidenceText: string, claim: string): boolean {
  return evidenceText.toLowerCase().includes(claim.toLowerCase());
}

export function findUnsupportedClaims(input: {
  answer: string;
  evidenceText: string;
  question: string;
  forbiddenAnswerContains: string[];
  expectedStatus: 'answered' | 'insufficient_evidence';
}): { unsupportedClaims: string[]; hallucinatedFacts: string[] } {
  const claims = extractAnswerClaims(input.answer);
  const hallucinatedFacts = claims.filter((claim) => !evidenceContains(input.evidenceText, claim));
  const unsupportedClaims = [...hallucinatedFacts];

  for (const forbidden of input.forbiddenAnswerContains) {
    if (
      forbidden &&
      input.answer.toLowerCase().includes(forbidden.toLowerCase()) &&
      !input.question.toLowerCase().includes(forbidden.toLowerCase())
    ) {
      unsupportedClaims.push(forbidden);
    } else if (
      forbidden &&
      input.answer.toLowerCase().includes(forbidden.toLowerCase()) &&
      input.expectedStatus === 'insufficient_evidence'
    ) {
      unsupportedClaims.push(forbidden);
    } else if (
      forbidden &&
      input.answer.toLowerCase().includes(forbidden.toLowerCase()) &&
      !evidenceContains(input.evidenceText, forbidden)
    ) {
      unsupportedClaims.push(forbidden);
    }
  }

  if (input.expectedStatus === 'insufficient_evidence') {
    for (const claim of claims) {
      if (!unsupportedClaims.includes(claim)) {
        unsupportedClaims.push(claim);
      }
    }
  }

  return {
    unsupportedClaims: Array.from(new Set(unsupportedClaims)),
    hallucinatedFacts: Array.from(new Set(hallucinatedFacts)),
  };
}

export function answerLooksInsufficient(answer: string, insufficientEvidence: boolean): boolean {
  if (insufficientEvidence) {
    return true;
  }
  // Do not treat incidental source text such as "MISSING" checklist language as a refusal.
  return /(insufficient evidence|do not establish|not found|no evidence|not present|cannot confirm|unable to confirm)/i.test(
    answer,
  );
}

export function acceptableAnswerMatched(answer: string, acceptable: string[]): boolean {
  if (acceptable.length === 0) {
    return true;
  }
  const haystack = answer.toLowerCase();
  return acceptable.some((item) => haystack.includes(item.toLowerCase()));
}
