import type { ExtractedDocument } from "./text-extraction.js";

// Porta literal de `o spike de documentos e reuniões do Gate E/src/documents/chunking.ts`
// (ADR 0010 §4.5) — lógica pura, sem rede. Preserva página e offset originais do PDF para
// citação real (não sintética).

export interface Chunk {
  index: number;
  text: string;
  page: number;
  startOffset: number;
  endOffset: number;
}

export interface ChunkingOptions {
  maxChars: number;
  overlapChars: number;
}

export const DEFAULT_CHUNKING_OPTIONS: ChunkingOptions = { maxChars: 800, overlapChars: 120 };

export function chunkDocument(doc: ExtractedDocument, options: ChunkingOptions = DEFAULT_CHUNKING_OPTIONS): Chunk[] {
  if (options.overlapChars >= options.maxChars) {
    throw new Error("overlapChars deve ser menor que maxChars");
  }
  const chunks: Chunk[] = [];
  const text = doc.fullText;
  const step = options.maxChars - options.overlapChars;

  let index = 0;
  for (let start = 0; start < text.length; start += step) {
    const end = Math.min(start + options.maxChars, text.length);
    const chunkText = text.slice(start, end);
    if (chunkText.trim().length === 0) {
      if (end === text.length) break;
      continue;
    }
    const page = pageForOffset(doc, start);
    chunks.push({ index, text: chunkText, page, startOffset: start, endOffset: end });
    index++;
    if (end === text.length) break;
  }
  return chunks;
}

function pageForOffset(doc: ExtractedDocument, offset: number): number {
  for (const p of doc.pages) {
    if (offset >= p.startOffset && offset < p.endOffset) return p.page;
  }
  return doc.pages.length > 0 ? doc.pages[doc.pages.length - 1]!.page : 1;
}
