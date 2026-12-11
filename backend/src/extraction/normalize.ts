const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Normalizes extracted text for downstream parsing while leaving the original
 * raw text untouched for audit traceability.
 */
export function normalizeExtractedText(raw: string): string {
  if (!raw) {
    return '';
  }

  const normalizedUnicode = raw
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, '');

  const cleanedChars = Array.from(normalizedUnicode)
    .map((char) => {
      const code = char.charCodeAt(0);
      if (char === '\n' || char === '\t') {
        return char;
      }
      if (code < 32 || code === 127) {
        return ' ';
      }
      return char;
    })
    .join('');

  return cleanedChars
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Determines whether extracted text is too sparse, garbled, or low-confidence
 * to be treated as readable information.
 */
export function isTextUnreadable(text: string, ocrConfidence?: number | null): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return true;
  }

  if (typeof ocrConfidence === 'number' && ocrConfidence < 45) {
    return true;
  }

  const alphanumericCount = (trimmed.match(/[A-Za-z0-9]/g) ?? []).length;
  if (alphanumericCount < 12) {
    return true;
  }

  const nonWhitespace = trimmed.replace(/\s+/g, '');
  if (nonWhitespace.length === 0) {
    return true;
  }

  const noiseChars = (nonWhitespace.match(/[^A-Za-z0-9.,:/()\-&'"$€£%#]/g) ?? []).length;
  const noiseRatio = noiseChars / nonWhitespace.length;
  return noiseRatio > 0.45;
}

/**
 * Checks whether an individual extracted value looks redacted, corrupted, or
 * explicitly unreadable.
 */
export function isValueUnreadable(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }

  if (/^([?*#._\-X~])\1{2,}$/i.test(trimmed)) {
    return true;
  }

  if (/^\[?(illegible|unreadable|redacted|blurred|unknown)\]?$/i.test(trimmed)) {
    return true;
  }

  const alphaNum = (trimmed.match(/[A-Za-z0-9]/g) ?? []).length;
  if (alphaNum < 2) {
    return true;
  }

  return false;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Normalizes unambiguous date strings into YYYY-MM-DD.
 * Returns null if the format is invalid or unparseable (never invents a date).
 */
export function normalizeDateValue(rawDate: string): string | null {
  const trimmed = rawDate.trim().replace(/\.$/, '');

  // ISO: YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return isValidCalendarDate(year, month, day)
      ? `${year}-${pad2(month)}-${pad2(day)}`
      : null;
  }

  // DD Month YYYY (e.g., 15 January 2026 or 15 Jan 2026)
  const dmyText = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+(\d{4})$/.exec(trimmed);
  if (dmyText) {
    const day = Number(dmyText[1]);
    const monthStr = MONTH_MAP[dmyText[2].toLowerCase()];
    const year = Number(dmyText[3]);
    if (monthStr && isValidCalendarDate(year, Number(monthStr), day)) {
      return `${year}-${monthStr}-${pad2(day)}`;
    }
    return null;
  }

  // Month DD, YYYY (e.g., January 15, 2026)
  const mdyText = /^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(trimmed);
  if (mdyText) {
    const monthStr = MONTH_MAP[mdyText[1].toLowerCase()];
    const day = Number(mdyText[2]);
    const year = Number(mdyText[3]);
    if (monthStr && isValidCalendarDate(year, Number(monthStr), day)) {
      return `${year}-${monthStr}-${pad2(day)}`;
    }
    return null;
  }

  // DD/MM/YYYY or DD-MM-YYYY (prefer DD/MM when day > 12; otherwise only parse if unambiguous)
  const slashMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);

    if (first > 12 && second <= 12) {
      return isValidCalendarDate(year, second, first)
        ? `${year}-${pad2(second)}-${pad2(first)}`
        : null;
    }
    if (second > 12 && first <= 12) {
      return isValidCalendarDate(year, first, second)
        ? `${year}-${pad2(first)}-${pad2(second)}`
        : null;
    }
    // Both <= 12: default to DD/MM/YYYY if same (e.g. 05/05/2026), else keep raw without guessing
    if (first === second && isValidCalendarDate(year, first, second)) {
      return `${year}-${pad2(first)}-${pad2(second)}`;
    }
    return null;
  }

  return null;
}

/**
 * Normalizes a monetary coverage amount string (e.g. "$5,000,000" -> "USD 5000000.00").
 */
export function normalizeCurrencyAmount(rawAmount: string): string | null {
  const trimmed = rawAmount.trim();
  const match =
    /^(USD|EUR|GBP|AUD|CAD|SGD|INR|\$|€|£)?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]{1,2}))?\s*(USD|EUR|GBP|AUD|CAD|SGD|INR)?$/i.exec(
      trimmed,
    );
  if (!match) {
    return null;
  }

  const symbolMap: Record<string, string> = {
    $: 'USD',
    '€': 'EUR',
    '£': 'GBP',
  };

  const rawCurrency = (match[1] ?? match[4] ?? '').toUpperCase();
  const currency = symbolMap[rawCurrency] ?? (rawCurrency || null);
  const integerPart = match[2].replace(/,/g, '');
  const decimalPart = (match[3] ?? '00').padEnd(2, '0');
  const numeric = `${integerPart}.${decimalPart}`;

  return currency ? `${currency} ${numeric}` : numeric;
}
