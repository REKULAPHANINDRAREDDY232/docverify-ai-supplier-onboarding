import {
  DetectedDocumentType,
  ExtractedFieldKey,
  ExtractedFieldStatus,
  ExtractionMethod,
} from '@prisma/client';
import {
  isTextUnreadable,
  normalizeCurrencyAmount,
  normalizeDateValue,
  normalizeExtractedText,
} from '../../src/extraction/normalize';
import { identifyDocumentType } from '../../src/extraction/classifier';
import { extractFieldsFromPages } from '../../src/extraction/fieldExtractor';
import { parseDocumentBuffer } from '../../src/extraction/documentParser';
import type { OcrProvider } from '../../src/extraction/ocrProvider';

/**
 * Generates a valid multi-page PDF 1.4 buffer with real text streams that pdf-parse extracts cleanly.
 */
function buildDigitalPdf(pagesLines: string[][]): Buffer {
  const objects: string[] = [];
  const pageObjectIds: number[] = [];

  // Object 1: Catalog, Object 2: Pages, Object 3: Font
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  objects.push(''); // placeholder for object 2 (Pages)
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj');

  let nextId = 4;
  for (const lines of pagesLines) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjectIds.push(pageId);

    const escapedCommands = lines
      .map((line, index) => {
        const safe = line.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
        const y = 740 - index * 18;
        return `1 0 0 1 50 ${y} Tm (${safe}) Tj`;
      })
      .join('\n');
    const stream = `BT\n/F1 12 Tf\n${escapedCommands}\nET\n`;

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj`,
    );
  }

  const kids = pageObjectIds.map((id) => `${id} 0 R`).join(' ');
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageObjectIds.length} >>\nendobj`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${obj}\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

function buildScannedPdfWithEmbeddedJpeg(): Buffer {
  // Minimal valid PDF with empty text stream + embedded JPEG marker payload so OCR fallback triggers
  const fakeJpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from('JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00', 'binary'),
    Buffer.alloc(64, 0xaa),
    Buffer.from([0xff, 0xd9]),
  ]);
  const emptyPdf = buildDigitalPdf([['']]);
  return Buffer.concat([emptyPdf, fakeJpeg]);
}

describe('Extraction normalization utilities', () => {
  it('normalizes whitespace, line endings, and ligatures without mutating input', () => {
    const raw = 'Legal\u00a0Company\tName:  Acme\uFB01le   Logistics\r\n\r\n\r\nReg\u00adNumber: 12345  ';
    const normalized = normalizeExtractedText(raw);
    expect(normalized).toBe('Legal Company Name: Acmefile Logistics\n\nRegNumber: 12345');
    expect(raw).toContain('\r\n');
  });

  it('normalizes unambiguous dates and rejects ambiguous numeric dates', () => {
    expect(normalizeDateValue('2026-03-15')).toBe('2026-03-15');
    expect(normalizeDateValue('15 March 2026')).toBe('2026-03-15');
    expect(normalizeDateValue('March 15, 2026')).toBe('2026-03-15');
    expect(normalizeDateValue('28/02/2027')).toBe('2027-02-28');
    // Both day and month <= 12 -> ambiguous -> null
    expect(normalizeDateValue('04/05/2026')).toBeNull();
    expect(normalizeDateValue('not a date')).toBeNull();
  });

  it('normalizes currency amounts', () => {
    expect(normalizeCurrencyAmount('$5,000,000')).toBe('USD 5000000.00');
    expect(normalizeCurrencyAmount('EUR 2,500,000.50')).toBe('EUR 2500000.50');
    expect(normalizeCurrencyAmount('£1,000,000')).toBe('GBP 1000000.00');
  });

  it('detects unreadable or garbled text', () => {
    expect(isTextUnreadable('')).toBe(true);
    expect(isTextUnreadable('??? ### $$$ %%% @@@')).toBe(true);
    expect(isTextUnreadable('Certificate of Incorporation Legal Company Name: Acme Ltd')).toBe(false);
  });
});

describe('Document type identification', () => {
  it('identifies Business Registration, Bank Confirmation, and Insurance Certificate', () => {
    expect(
      identifyDocumentType(
        'Certificate of Incorporation\nBusiness Registration Certificate\nCompany Registration Number: REG-9988',
      ).detectedType,
    ).toBe(DetectedDocumentType.BUSINESS_REGISTRATION);

    expect(
      identifyDocumentType(
        'Bank Confirmation Letter\nAccount Holder Name: Nordic Freight AB\nIBAN: SE4550000000058398257466\nSWIFT: ESSESESS',
      ).detectedType,
    ).toBe(DetectedDocumentType.BANK_CONFIRMATION);

    expect(
      identifyDocumentType(
        'Certificate of Insurance\nPublic Liability Policy Number: POL-2026\nCoverage Amount: USD 5,000,000',
      ).detectedType,
    ).toBe(DetectedDocumentType.INSURANCE_CERTIFICATE);
  });

  it('returns UNKNOWN when text has no clear document markers', () => {
    const result = identifyDocumentType('General supplier notes without headers or identifiers.');
    expect(result.detectedType).toBe(DetectedDocumentType.UNKNOWN);
    expect(result.isAmbiguous).toBe(false);
  });
});

describe('Structured field extraction & edge cases', () => {
  it('extracts all 7 fields with page numbers and verbatim excerpts without inventing missing fields', () => {
    const page1 = [
      'Certificate of Incorporation',
      'Legal Company Name: Horizon Precision Parts Ltd',
      'Trading Name: Horizon Parts',
      'Registration Number: UK-88442211',
      'Issue Date: 15 January 2026',
    ].join('\n');
    const page2 = [
      'Bank Account Holder: Horizon Precision Parts Ltd',
      'Coverage Amount: USD 5,000,000',
      'Expiry Date: 2028-01-14',
    ].join('\n');

    const fields = extractFieldsFromPages(
      [
        {
          pageNumber: 1,
          rawText: page1,
          normalizedText: page1,
          isUnreadable: false,
        },
        {
          pageNumber: 2,
          rawText: page2,
          normalizedText: page2,
          isUnreadable: false,
        },
      ],
      DetectedDocumentType.BUSINESS_REGISTRATION,
    );

    const byKey = new Map(fields.map((f) => [f.fieldKey, f]));
    expect(byKey.get(ExtractedFieldKey.LEGAL_COMPANY_NAME)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      value: 'Horizon Precision Parts Ltd',
      pageNumber: 1,
    });
    expect(byKey.get(ExtractedFieldKey.TRADING_NAME)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      value: 'Horizon Parts',
      pageNumber: 1,
    });
    expect(byKey.get(ExtractedFieldKey.REGISTRATION_NUMBER)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      value: 'UK-88442211',
      pageNumber: 1,
    });
    expect(byKey.get(ExtractedFieldKey.ISSUE_DATE)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      normalizedValue: '2026-01-15',
      pageNumber: 1,
    });
    expect(byKey.get(ExtractedFieldKey.EXPIRY_DATE)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      normalizedValue: '2028-01-14',
      pageNumber: 2,
    });
    expect(byKey.get(ExtractedFieldKey.BANK_ACCOUNT_HOLDER)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      value: 'Horizon Precision Parts Ltd',
      pageNumber: 2,
    });
    expect(byKey.get(ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT)).toMatchObject({
      status: ExtractedFieldStatus.EXTRACTED,
      normalizedValue: 'USD 5000000.00',
      pageNumber: 2,
    });
  });

  it('marks missing fields as MISSING and never invents values', () => {
    const text = 'Certificate of Incorporation\nLegal Company Name: Minimal Corp';
    const fields = extractFieldsFromPages(
      [
        {
          pageNumber: 1,
          rawText: text,
          normalizedText: text,
          isUnreadable: false,
        },
      ],
      DetectedDocumentType.BUSINESS_REGISTRATION,
    );

    const byKey = new Map(fields.map((f) => [f.fieldKey, f]));
    expect(byKey.get(ExtractedFieldKey.LEGAL_COMPANY_NAME)?.status).toBe(
      ExtractedFieldStatus.EXTRACTED,
    );
    expect(byKey.get(ExtractedFieldKey.BANK_ACCOUNT_HOLDER)).toMatchObject({
      status: ExtractedFieldStatus.MISSING,
      value: null,
      pageNumber: null,
    });
    expect(byKey.get(ExtractedFieldKey.INSURANCE_COVERAGE_AMOUNT)).toMatchObject({
      status: ExtractedFieldStatus.MISSING,
      value: null,
      pageNumber: null,
    });
  });

  it('flags conflicting values across pages as AMBIGUOUS and redacted values as UNREADABLE', () => {
    const page1 = [
      'Legal Company Name: Alpha Supplies Ltd',
      'Registration Number: [REDACTED]',
      'Issue Date: 04/05/2026',
    ].join('\n');
    const page2 = 'Legal Company Name: Beta Holdings Ltd';
    const fields = extractFieldsFromPages(
      [
        {
          pageNumber: 1,
          rawText: page1,
          normalizedText: page1,
          isUnreadable: false,
        },
        {
          pageNumber: 2,
          rawText: page2,
          normalizedText: page2,
          isUnreadable: false,
        },
      ],
      DetectedDocumentType.BUSINESS_REGISTRATION,
    );

    const byKey = new Map(fields.map((f) => [f.fieldKey, f]));
    const legal = byKey.get(ExtractedFieldKey.LEGAL_COMPANY_NAME);
    expect(legal?.status).toBe(ExtractedFieldStatus.AMBIGUOUS);
    expect(legal?.value).toBeNull();
    expect(legal?.candidates).toHaveLength(2);
    expect(legal?.ambiguityReason).toMatch(/conflicting values/i);

    const reg = byKey.get(ExtractedFieldKey.REGISTRATION_NUMBER);
    expect(reg?.status).toBe(ExtractedFieldStatus.UNREADABLE);
    expect(reg?.value).toBeNull();

    const issue = byKey.get(ExtractedFieldKey.ISSUE_DATE);
    expect(issue?.status).toBe(ExtractedFieldStatus.AMBIGUOUS);
    expect(issue?.ambiguityReason).toContain('Ambiguous numeric date');
  });

  it('marks all fields UNREADABLE when the entire document has no readable text', () => {
    const fields = extractFieldsFromPages(
      [{ pageNumber: 1, rawText: '', normalizedText: '', isUnreadable: true }],
      DetectedDocumentType.UNKNOWN,
    );
    for (const field of fields) {
      expect(field.status).toBe(ExtractedFieldStatus.UNREADABLE);
      expect(field.value).toBeNull();
    }
  });
});

describe('Document parser (PDF digital text + OCR fallback)', () => {
  it('extracts multi-page digital PDF text while preserving page numbers and raw/normalized text', async () => {
    const pdf = buildDigitalPdf([
      ['Certificate of Incorporation', 'Legal Company Name: Atlas Industrial GmbH'],
      ['Registration Number: DE-554433', 'Issue Date: 2026-02-01'],
    ]);

    const parsed = await parseDocumentBuffer(pdf, 'application/pdf', { ocrEnabled: false });
    expect(parsed.extractionMethod).toBe(ExtractionMethod.PDF_TEXT);
    expect(parsed.pageCount).toBe(2);
    expect(parsed.pages).toHaveLength(2);
    expect(parsed.pages[0].pageNumber).toBe(1);
    expect(parsed.pages[0].normalizedText).toContain('Atlas Industrial GmbH');
    expect(parsed.pages[1].pageNumber).toBe(2);
    expect(parsed.pages[1].normalizedText).toContain('DE-554433');
    expect(parsed.rawText).toContain('Atlas Industrial GmbH');
  });

  it('uses OCR provider for PNG/JPG images', async () => {
    const mockOcr: OcrProvider = {
      recognize: jest.fn().mockResolvedValue({
        text: 'Bank Confirmation Letter\nAccount Holder Name: Atlas Industrial GmbH',
        confidence: 92.4,
      }),
    };

    const parsed = await parseDocumentBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png', {
      ocrEnabled: true,
      ocrProvider: mockOcr,
    });

    expect(mockOcr.recognize).toHaveBeenCalledTimes(1);
    expect(parsed.extractionMethod).toBe(ExtractionMethod.OCR);
    expect(parsed.pageCount).toBe(1);
    expect(parsed.pages[0].ocrConfidence).toBe(92.4);
    expect(parsed.pages[0].isUnreadable).toBe(false);
    expect(parsed.normalizedText).toContain('Atlas Industrial GmbH');
  });

  it('falls back to OCR for scanned PDFs with embedded images', async () => {
    const scannedPdf = buildScannedPdfWithEmbeddedJpeg();
    const mockOcr: OcrProvider = {
      recognize: jest.fn().mockResolvedValue({
        text: 'Certificate of Insurance\nCoverage Amount: USD 2,000,000\nExpiry Date: 2027-12-31',
        confidence: 88,
      }),
    };

    const parsed = await parseDocumentBuffer(scannedPdf, 'application/pdf', {
      ocrEnabled: true,
      ocrProvider: mockOcr,
    });

    expect(mockOcr.recognize).toHaveBeenCalledTimes(1);
    expect(parsed.extractionMethod).toBe(ExtractionMethod.OCR);
    expect(parsed.normalizedText).toContain('USD 2,000,000');
  });
});
