// Custo (doc 06 §12.1 "custo") — mesma tabela de preço pública aproximada e mesma ressalva já
// registrada em spike-05-ai-runtime/src/providers/pricing.ts: preço público, não uma métrica ao
// vivo do provider, mantida em sincronia manual.

export const OPENAI_EMBEDDING_PRICING_PER_1M: Record<string, number> = {
  "text-embedding-3-small": 0.02,
  "text-embedding-3-large": 0.13,
};

export const OPENAI_TRANSCRIPTION_PRICING_PER_MINUTE: Record<string, number> = {
  "whisper-1": 0.006,
};

// Deepgram Nova-3 — tabela pública documentada (doc 07 decisão #4), SEM chamada real (nenhuma
// credencial): Pay-as-you-go pré-paid ~US$ 0,0043/minuto para Nova-3 com diarização incluída no
// mesmo preço (não é um add-on cobrado à parte). Mantido aqui só como referência de custo
// estimado para a decisão já tomada, não como preço validado ao vivo.
export const DEEPGRAM_NOVA3_PRICING_PER_MINUTE_USD = 0.0043;

export function embeddingCostUsd(model: string, inputTokens: number): number {
  const pricePer1M = OPENAI_EMBEDDING_PRICING_PER_1M[model] ?? 0.02;
  return Math.round(((inputTokens / 1_000_000) * pricePer1M) * 1_000_000) / 1_000_000;
}

export function transcriptionCostUsd(model: string, audioDurationSeconds: number): number {
  const pricePerMinute = OPENAI_TRANSCRIPTION_PRICING_PER_MINUTE[model] ?? 0.006;
  const minutes = audioDurationSeconds / 60;
  return Math.round(minutes * pricePerMinute * 1_000_000) / 1_000_000;
}

export function deepgramEstimatedCostUsd(audioDurationSeconds: number): number {
  const minutes = audioDurationSeconds / 60;
  return Math.round(minutes * DEEPGRAM_NOVA3_PRICING_PER_MINUTE_USD * 1_000_000) / 1_000_000;
}
