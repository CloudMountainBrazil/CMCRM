import { chatViaGateway, type GatewayOptions } from "ai-gateway";
import { resolveModelSpec, type TokenUsage } from "./model-catalog.js";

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


export interface CnpjVisionResult {
  cnpj: string | null;
  model: string;
  usage: TokenUsage & { costUsd: number };
}

/**
 * Fase 4 do doc 14 (D11) — passou a ir pelo ai-proxy do CMSaaS.
 *
 * Vai pela rota `chat` e não por `generate-json`, e o motivo é o `response_format`: esta chamada
 * usa `json_schema` com `strict: true`, que amarra a resposta a um esquema exato. `generate-json`
 * só sabe pedir `json_object` — "devolva um JSON qualquer". Trocar um pelo outro faria o modelo
 * poder devolver um objeto com outro formato, e a extração passaria a falhar de vez em quando,
 * de um jeito que só aparece em produção.
 *
 * A rota `chat` transporta o corpo NATIVO, então o esquema estrito atravessa intacto — junto com
 * a imagem, que viaja como `image_url` no mesmo bloco de conteúdo de sempre.
 */
export async function extractCnpjFromImage(gateway: GatewayOptions, imageBuffer: Buffer, mimeType: string): Promise<CnpjVisionResult> {
  const spec = resolveModelSpec("openai", "extracao").spec;
  const dataUri = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;

  const resultado = await chatViaGateway(
    gateway,
    {
      taskType: "sistema:ocr-cnpj",
      provider: "openai",
      model: spec.model,
      body: {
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
      },
    },
    { agentKey: "sistema:ocr-cnpj", triggerType: "automation" }
  );

  if (!resultado.ok) throw new CnpjVisionExtractionError(resultado.motivo);

  const corpo = resultado.dados.providerResponse as { choices?: Array<{ message?: { content?: string | null } }> };
  const usage = {
    inputTokens: resultado.dados.inputTokens,
    outputTokens: resultado.dados.outputTokens,
    cachedInputTokens: resultado.dados.cachedInputTokens,
    // O custo passa a ser o COBRADO pelo CMSaaS, com o markup do plano da instalação dentro —
    // `computeCostUsd` estimava o preço de tabela do provedor, que não é o que a organização paga.
    costUsd: resultado.custoCobradoUsd,
  };

  const raw = corpo?.choices?.[0]?.message?.content;
  if (!raw) return { cnpj: null, model: spec.model, usage };
  const parsed = JSON.parse(raw) as { cnpj: string | null };
  return { cnpj: parsed.cnpj, model: spec.model, usage };
}
