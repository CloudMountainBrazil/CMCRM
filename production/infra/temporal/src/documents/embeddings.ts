export interface EmbeddingUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

const OPENAI_EMBEDDING_PRICING_PER_1M: Record<string, number> = {
  "text-embedding-3-small": 0.02,
  "text-embedding-3-large": 0.13,
};

export function embeddingCostUsd(model: string, inputTokens: number): number {
  const pricePer1M = OPENAI_EMBEDDING_PRICING_PER_1M[model] ?? 0.02;
  return Math.round(((inputTokens / 1_000_000) * pricePer1M) * 1_000_000) / 1_000_000;
}

/**
 * Porta quase literal de `prototype/packages/spike-10-documents-meetings/src/documents/
 * embeddings.ts` (ADR 0010 §4.6) — chamada real a `POST /v1/embeddings` (`text-embedding-3-
 * small`, 1536 dims), reaproveitando a MESMA credencial `OPENAI_API_KEY` já validada no Spike
 * 5. `fetch` puro (mesma decisão de custo/benefício do ADR 0009 §11): uma única operação
 * uniforme não justifica SDK extra.
 */
export async function embedTexts(apiKey: string, texts: string[], model = "text-embedding-3-small"): Promise<{ vectors: number[][]; usage: EmbeddingUsage }> {
  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model, input: texts }),
  });
  if (!response.ok) {
    throw new Error(`OpenAI embeddings falhou: ${response.status} ${await response.text()}`);
  }
  const body = (await response.json()) as {
    data: Array<{ embedding: number[]; index: number }>;
    usage: { prompt_tokens: number; total_tokens: number };
  };
  const vectors = [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
  const inputTokens = body.usage.prompt_tokens;
  const costUsd = embeddingCostUsd(model, inputTokens);
  return { vectors, usage: { inputTokens, outputTokens: 0, costUsd } };
}
