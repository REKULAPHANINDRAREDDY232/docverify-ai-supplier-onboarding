import { createWorker } from 'tesseract.js';

export interface OcrResult {
  text: string;
  confidence: number;
}

export interface OcrProvider {
  recognize(buffer: Buffer): Promise<OcrResult>;
}

/**
 * Tesseract.js OCR provider for PNG/JPG images and embedded scanned PDF images.
 * Runs in-process without external system binaries.
 */
export class TesseractOcrProvider implements OcrProvider {
  async recognize(buffer: Buffer): Promise<OcrResult> {
    const worker = await createWorker('eng');
    try {
      const result = await worker.recognize(buffer);
      return {
        text: result.data.text ?? '',
        confidence: typeof result.data.confidence === 'number' ? result.data.confidence : 0,
      };
    } finally {
      await worker.terminate();
    }
  }
}

export const defaultOcrProvider: OcrProvider = new TesseractOcrProvider();
