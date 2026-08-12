import { computeCostUsd, resolveModelSpec, type TokenUsage } from "./model-catalog.js";

/**
 * Fase 2 (doc 14 §2 item 13) — OCR real de CNPJ por visão, agora executado dentro de uma
 * Activity do Temporal (`extractCnpjFromImageActivity`) e não mais dentro do request HTTP.
 *
 * Espelha `apps/api/src/modules/cnpj-enrichment/vision-cnpj-extractor.ts`, que continua
 * existindo para o ÚNICO caminho que não tem organização: o wizard de Setup, executado antes
 * de a primeira organização existir (sem tenant não há `ai_runs` para registrar custo nem
 * sessão para acompanhar um job assíncrono). Mesma duplicação deliberada já usada por
 * `filesystem-storage.ts`, que também existe nos dois pacotes.
 *
 * Diferenças reais em relação à cópia da API, todas exigidas por esta fase:
 * - devolve o `usage` real (tokens + custo) em vez de descartá-lo;
 * - modelo e preço vêm do catálogo (`model-catalog.ts`, tarefa `extracao` — OCR é extração
 *   estruturada por definição), com data de verificação, em vez de um id fixo no arquivo.
 */
export class CnpjVisionExtractionError extends Error {}

const VISION_TIMEOUT_MS = 30_000;

export interface CnpjVisionResult {
  cnpj: string | null;
  model: string;
  usage: TokenUsage & { costUsd: number };
}

export async function extractCnpjFromImage(apiKey: string, imageBuffer: Buffer, mimeType: string): Promise<CnpjVisionResult> {
  const spec = resolveModelSpec("openai", "extracao").spec;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
  try {
    const dataUri = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: spec.model,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Esta imagem é um documento oficial brasileiro (Cartão CNPJ, comprovante de inscrição ou similar). Extraia SOMENTE o número de CNPJ (14 dígitos) que aparece no documento. Se não conseguir identificar um CNPJ real na imagem, responda com cnpj null.",
              },
              { type: "image_url", image_url: { url: dataUri } },
            ],
          },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "cnpj_extraction",
            schema: {
              type: "object",
              properties: { cnpj: { type: ["string", "null"] } },
              required: ["cnpj"],
              additionalProperties: false,
            },
            strict: true,
          },
        },
      }),
    });
    if (!response.ok) {
      throw new CnpjVisionExtractionError(`OpenAI vision (extração de CNPJ) falhou: ${response.status} ${await response.text()}`);
    }
    const body = (await response.json()) as {
      choices: Array<{ message: { content: string | null } }>;
      usage: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } };
    };
    const cachedInputTokens = body.usage.prompt_tokens_details?.cached_tokens ?? 0;
    const usage = {
      inputTokens: body.usage.prompt_tokens,
      outputTokens: body.usage.completion_tokens,
      cachedInputTokens,
      costUsd: computeCostUsd(spec, { inputTokens: body.usage.prompt_tokens, outputTokens: body.usage.completion_tokens, cachedInputTokens }),
    };

    const raw = body.choices[0]?.message.content;
    if (!raw) return { cnpj: null, model: spec.model, usage };
    const parsed = JSON.parse(raw) as { cnpj: string | null };
    return { cnpj: parsed.cnpj, model: spec.model, usage };
  } finally {
    clearTimeout(timeout);
  }
}
