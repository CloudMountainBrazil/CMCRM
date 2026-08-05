import type { EmbeddingProvider, ModelCallUsage } from "../ports.js";
import { embeddingCostUsd } from "./cost.js";

// Adapter real de EmbeddingProvider (doc 06 §11.2) sobre a API de embeddings da OpenAI —
// reaproveita a MESMA credencial já usada e validada no Spike 5 (OPENAI_API_KEY,
// spike-05-ai-runtime/.env), via dependência de workspace. `fetch` puro (mesma decisão de
// custo/benefício do ADR 0009 §11: uma única operação uniforme não justifica SDK extra) — o
// domínio nunca importa a SDK da OpenAI diretamente, só esta interface (mesmo espírito do
// spike-05-ai-runtime/src/providers/base.ts para ModelProvider).
export function createOpenAiEmbeddingProvider(apiKey: string, model = "text-embedding-3-small"): EmbeddingProvider {
  return {
    id: `openai:${model}`,

    async embed(texts: string[]): Promise<{ vectors: number[][]; usage: ModelCallUsage }> {
      const response = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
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
    },
  };
}
