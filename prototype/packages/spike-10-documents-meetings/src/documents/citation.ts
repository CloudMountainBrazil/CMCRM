import type { Chunk } from "./chunking.js";

export interface Citation {
  documentName: string;
  page: number;
  excerpt: string;
  startOffset: number;
  endOffset: number;
  score?: number;
}

const MAX_EXCERPT_CHARS = 240;

// Citação (doc 06 §12.1 "citação") — lógica pura: dado um chunk (com página/offset reais
// preservados desde a extração do PDF, src/documents/pdf.ts + chunking.ts) e opcionalmente um
// score de similaridade (vindo de um retrieval vetorial), monta o objeto de citação que a UI/
// agente de IA apresenta ao usuário. O retrieval por similaridade em si (pgvector) já foi
// validado de forma independente pelo Spike 2 (ADR 0002) — não precisa ser reprovado aqui.
export function buildCitation(documentName: string, chunk: Chunk, score?: number): Citation {
  const excerpt = chunk.text.length > MAX_EXCERPT_CHARS ? `${chunk.text.slice(0, MAX_EXCERPT_CHARS)}…` : chunk.text;
  return {
    documentName,
    page: chunk.page,
    excerpt: excerpt.trim(),
    startOffset: chunk.startOffset,
    endOffset: chunk.endOffset,
    score,
  };
}

export function formatCitation(citation: Citation): string {
  return `[${citation.documentName}, p. ${citation.page}] "${citation.excerpt}"`;
}
