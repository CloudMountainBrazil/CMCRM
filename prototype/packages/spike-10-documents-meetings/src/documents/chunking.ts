import type { ExtractedDocument } from "./pdf.js";

export interface Chunk {
  index: number;
  text: string;
  page: number; // página onde o chunk COMEÇA (um chunk nunca atravessa mais do que isto para citação)
  startOffset: number; // offset no fullText do documento
  endOffset: number;
}

export interface ChunkingOptions {
  maxChars: number;
  overlapChars: number;
}

export const DEFAULT_CHUNKING_OPTIONS: ChunkingOptions = { maxChars: 800, overlapChars: 120 };

// Chunking por tamanho fixo com overlap (doc 06 §12.1 "chunking" / doc 06 §5.2 "estratégia de
// chunks", mesmo termo usado lá para bundle splitting, reaproveitado aqui para conteúdo textual)
// — lógica pura, sem dependência de rede ou de nenhuma credencial. Preserva página e offset
// originais do PDF para que cada chunk carregue proveniência real (necessário para citação).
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
