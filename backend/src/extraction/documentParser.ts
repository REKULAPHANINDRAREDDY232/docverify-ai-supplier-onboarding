import { ExtractionMethod } from '@prisma/client';
import pdfParse from 'pdf-parse';
import { env } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { isTextUnreadable, normalizeExtractedText } from './normalize';
import { defaultOcrProvider, type OcrProvider } from './ocrProvider';

export interface ParsedPage {
  pageNumber: number;
  rawText: string;
  normalizedText: string;
  extractionMethod: ExtractionMethod;
  ocrConfidence: number | null;
  isUnreadable: boolean;
}

export interface ParsedDocument {
  pages: ParsedPage[];
  pageCount: number;
  rawText: string;
  normalizedText: string;
  extractionMethod: ExtractionMethod;
  pdfInfo: Record<string, unknown> | null;
  ocrUsed: boolean;
  warnings: string[];
}

export interface ParseTimingHooks {
  recordPdfTextExtraction?(durationMs: number): void;
  recordOcr?(durationMs: number): void;
}

export interface ParseDocumentOptions {
  ocrProvider?: OcrProvider;
  ocrEnabled?: boolean;
  timing?: ParseTimingHooks;
}

function elapsedMs(startedAt: number): number {
  return Math.max(0, performance.now() - startedAt);
}

async function recognizeWithTiming(
  ocrProvider: OcrProvider,
  buffer: Buffer,
  timing?: ParseTimingHooks,
) {
  const startedAt = performance.now();
  try {
    return await ocrProvider.recognize(buffer);
  } finally {
    timing?.recordOcr?.(elapsedMs(startedAt));
  }
}

/**
 * Extracts embedded JPEG image buffers from a scanned PDF binary so they can
 * be passed to OCR when digital PDF text extraction yields no readable text.
 */
export function extractEmbeddedJpegsFromPdf(pdfBuffer: Buffer): Buffer[] {
  const images: Buffer[] = [];
  let offset = 0;

  while (offset < pdfBuffer.length - 3) {
    // JPEG Start Of Image (FF D8 FF)
    const start = pdfBuffer.indexOf(Buffer.from([0xff, 0xd8, 0xff]), offset);
    if (start === -1) break;

    // JPEG End Of Image (FF D9)
    const end = pdfBuffer.indexOf(Buffer.from([0xff, 0xd9]), start + 3);
    if (end === -1) break;

    const candidate = pdfBuffer.subarray(start, end + 2);
    if (candidate.length >= 64) {
      images.push(Buffer.from(candidate));
    }
    offset = end + 2;
  }

  return images;
}

async function parsePdfPages(pdfBuffer: Buffer): Promise<{
  pageTexts: string[];
  numpages: number;
  info: Record<string, unknown> | null;
}> {
  const pageTexts: string[] = [];

  const result = await pdfParse(Uint8Array.from(pdfBuffer) as unknown as Buffer, {
    pagerender: async (pageData: {
      getTextContent: () => Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
    }) => {
      const textContent = await pageData.getTextContent();
      let lastY: number | undefined;
      let pageText = '';

      for (const item of textContent.items as Array<{
        str?: string;
        transform?: number[];
        hasEOL?: boolean;
      }>) {
        const text = item.str ?? '';
        const y = item.transform?.[5];
        if (lastY !== undefined && y !== undefined && Math.abs(y - lastY) > 2) {
          pageText += '\n';
        } else if (pageText.length > 0 && !pageText.endsWith('\n') && !pageText.endsWith(' ')) {
          pageText += ' ';
        }
        pageText += text;
        if (item.hasEOL) {
          pageText += '\n';
        }
        if (y !== undefined) {
          lastY = y;
        }
      }

      pageTexts.push(pageText);
      return pageText;
    },
  });

  const numpages = Math.max(result.numpages || pageTexts.length || 1, 1);

  if (pageTexts.length === 0) {
    pageTexts.push(result.text ?? '');
  }

  return {
    pageTexts,
    numpages,
    info:
      result.info && typeof result.info === 'object'
        ? (result.info as Record<string, unknown>)
        : null,
  };
}

/**
 * Extracts text from digital PDFs (preserving page numbers and PDF metadata),
 * and runs OCR fallback for JPG/PNG images and scanned PDFs.
 */
export async function parseDocumentBuffer(
  buffer: Buffer,
  mimeType: string,
  options: ParseDocumentOptions = {},
): Promise<ParsedDocument> {
  const ocrProvider = options.ocrProvider ?? defaultOcrProvider;
  const ocrEnabled = options.ocrEnabled ?? env.OCR_ENABLED;
  const warnings: string[] = [];

  if (mimeType === 'image/jpeg' || mimeType === 'image/png') {
    if (!ocrEnabled) {
      warnings.push('OCR is disabled; image text could not be extracted.');
      const page: ParsedPage = {
        pageNumber: 1,
        rawText: '',
        normalizedText: '',
        extractionMethod: ExtractionMethod.OCR,
        ocrConfidence: null,
        isUnreadable: true,
      };
      return {
        pages: [page],
        pageCount: 1,
        rawText: '',
        normalizedText: '',
        extractionMethod: ExtractionMethod.OCR,
        pdfInfo: null,
        ocrUsed: false,
        warnings,
      };
    }

    try {
      const ocr = await recognizeWithTiming(ocrProvider, buffer, options.timing);
      const rawText = ocr.text;
      const normalizedText = normalizeExtractedText(rawText);
      const unreadable = isTextUnreadable(normalizedText, ocr.confidence);
      if (unreadable) {
        warnings.push(
          `OCR output for image was unreadable or low confidence (${Math.round(ocr.confidence)}%).`,
        );
      }

      const page: ParsedPage = {
        pageNumber: 1,
        rawText,
        normalizedText,
        extractionMethod: ExtractionMethod.OCR,
        ocrConfidence: ocr.confidence,
        isUnreadable: unreadable,
      };

      return {
        pages: [page],
        pageCount: 1,
        rawText,
        normalizedText,
        extractionMethod: ExtractionMethod.OCR,
        pdfInfo: null,
        ocrUsed: true,
        warnings,
      };
    } catch (error) {
      warnings.push(
        `OCR failed for image: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      const page: ParsedPage = {
        pageNumber: 1,
        rawText: '',
        normalizedText: '',
        extractionMethod: ExtractionMethod.OCR,
        ocrConfidence: 0,
        isUnreadable: true,
      };
      return {
        pages: [page],
        pageCount: 1,
        rawText: '',
        normalizedText: '',
        extractionMethod: ExtractionMethod.OCR,
        pdfInfo: null,
        ocrUsed: true,
        warnings,
      };
    }
  }

  if (mimeType === 'application/pdf') {
    const pdfStartedAt = performance.now();
    const parsed = await parsePdfPages(buffer);
    options.timing?.recordPdfTextExtraction?.(elapsedMs(pdfStartedAt));
    const pages: ParsedPage[] = parsed.pageTexts.map((raw, index) => {
      const normalized = normalizeExtractedText(raw);
      return {
        pageNumber: index + 1,
        rawText: raw,
        normalizedText: normalized,
        extractionMethod: ExtractionMethod.PDF_TEXT,
        ocrConfidence: null,
        isUnreadable: isTextUnreadable(normalized),
      };
    });

    let ocrUsed = false;
    const unreadablePages = pages.filter((page) => page.isUnreadable);

    // OCR fallback for scanned PDFs when one or more pages have no readable digital text.
    if (unreadablePages.length > 0 && ocrEnabled) {
      const embeddedJpegs = extractEmbeddedJpegsFromPdf(buffer);
      if (embeddedJpegs.length > 0) {
        for (let i = 0; i < unreadablePages.length && i < embeddedJpegs.length; i += 1) {
          const targetPage = unreadablePages[i];
          try {
            const ocr = await recognizeWithTiming(ocrProvider, embeddedJpegs[i], options.timing);
            ocrUsed = true;
            const normalized = normalizeExtractedText(ocr.text);
            targetPage.rawText = ocr.text;
            targetPage.normalizedText = normalized;
            targetPage.extractionMethod = ExtractionMethod.OCR;
            targetPage.ocrConfidence = ocr.confidence;
            targetPage.isUnreadable = isTextUnreadable(normalized, ocr.confidence);
            if (targetPage.isUnreadable) {
              warnings.push(
                `Page ${targetPage.pageNumber}: OCR fallback produced unreadable or low-confidence text.`,
              );
            }
          } catch (error) {
            warnings.push(
              `Page ${targetPage.pageNumber}: OCR fallback failed (${error instanceof Error ? error.message : 'unknown error'}).`,
            );
          }
        }
      } else {
        warnings.push(
          `PDF contains ${unreadablePages.length} page(s) with no selectable text and no embedded JPEG scan stream for OCR fallback.`,
        );
      }
    } else if (unreadablePages.length > 0 && !ocrEnabled) {
      warnings.push(
        `PDF contains ${unreadablePages.length} unreadable page(s) and OCR fallback is disabled.`,
      );
    }

    const methods = new Set(pages.map((p) => p.extractionMethod));
    const extractionMethod =
      methods.size > 1
        ? ExtractionMethod.HYBRID
        : methods.has(ExtractionMethod.OCR)
          ? ExtractionMethod.OCR
          : ExtractionMethod.PDF_TEXT;

    const rawText = pages
      .map((page) => `--- Page ${page.pageNumber} ---\n${page.rawText}`)
      .join('\n\n');
    const normalizedText = pages
      .map((page) => `--- Page ${page.pageNumber} ---\n${page.normalizedText}`)
      .join('\n\n')
      .trim();

    return {
      pages,
      pageCount: parsed.numpages,
      rawText,
      normalizedText,
      extractionMethod,
      pdfInfo: parsed.info,
      ocrUsed,
      warnings,
    };
  }

  throw new AppError(400, `Unsupported document MIME type for extraction: ${mimeType}`);
}
