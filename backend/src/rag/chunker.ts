import { createHash } from 'node:crypto';
import { normalizeExtractedText } from '../extraction/normalize';

export interface PageChunkInput {
  pageNumber: number;
  text: string;
}

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  content: string;
  contentHash: string;
}

export interface ChunkOptions {
  maxChunkChars?: number;
  overlapChars?: number;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Splits extracted page text into meaningful, paragraph/sentence-aware chunks
 * while preserving the originating page number and sequential chunk index.
 */
export function chunkPages(pages: PageChunkInput[], options: ChunkOptions = {}): TextChunk[] {
  const maxChunkChars = Math.max(100, options.maxChunkChars ?? 800);
  const overlapChars = Math.min(Math.floor(maxChunkChars / 3), Math.max(0, options.overlapChars ?? 120));

  const chunks: TextChunk[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const normalized = normalizeExtractedText(page.text);
    if (!normalized) continue;

    const paragraphs = normalized
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    let buffer = '';

    const flushBuffer = () => {
      const content = buffer.trim();
      if (!content) return;
      chunks.push({
        chunkIndex,
        pageNumber: page.pageNumber,
        content,
        contentHash: sha256(content),
      });
      chunkIndex += 1;
      buffer = overlapChars > 0 ? content.slice(-overlapChars).trim() : '';
    };

    for (const para of paragraphs) {
      if (para.length > maxChunkChars) {
        // Split oversized paragraph on sentence boundaries or fixed windows
        if (buffer.trim()) {
          flushBuffer();
          buffer = '';
        }
        let cursor = 0;
        while (cursor < para.length) {
          let end = Math.min(cursor + maxChunkChars, para.length);
          if (end < para.length) {
            const lastBreak = Math.max(para.lastIndexOf('. ', end), para.lastIndexOf(' ', end));
            if (lastBreak > cursor + Math.floor(maxChunkChars * 0.5)) {
              end = lastBreak + 1;
            }
          }
          const slice = para.slice(cursor, end).trim();
          if (slice) {
            chunks.push({
              chunkIndex,
              pageNumber: page.pageNumber,
              content: slice,
              contentHash: sha256(slice),
            });
            chunkIndex += 1;
          }
          if (end >= para.length) break;
          cursor = Math.max(end - overlapChars, cursor + 1);
        }
        continue;
      }

      const candidate = buffer ? `${buffer}\n\n${para}` : para;
      if (candidate.length > maxChunkChars && buffer.trim()) {
        flushBuffer();
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      } else {
        buffer = candidate;
      }
    }

    if (buffer.trim()) {
      const content = buffer.trim();
      chunks.push({
        chunkIndex,
        pageNumber: page.pageNumber,
        content,
        contentHash: sha256(content),
      });
      chunkIndex += 1;
    }
  }

  return chunks;
}
