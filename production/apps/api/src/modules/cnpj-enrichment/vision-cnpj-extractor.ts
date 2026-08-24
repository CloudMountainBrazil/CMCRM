import { chatViaGateway, type GatewayOptions } from "ai-gateway";

/**
 * OCR real via visão — passou a ir pelo ai-proxy do CMSaaS na Fase 4 do doc 14 (D11).
 *
 * Antes falava direto com `api.openai.com` usando `OPENAI_API_KEY` de plataforma. Era o SEXTO
 * caminho de saída de IA do CMCRM, e o único que sobrou fora do proxy depois de embeddings,
 * transcrição, briefing, OCR do worker e os 10 agentes — a medição do §4 desta fase contou os
 * seis antes de decidir, e este é o que o worker (`infra/temporal/src/ai/cnpj-vision.ts`) NÃO
 * cobre: aquele roda dentro de uma Activity, com organização real; este roda SÍNCRONO, no wizard
 * de Setup, ANTES de existir organização — não há tenant para registrar custo em `ai_runs`, e é
 * exatamente por isso que os dois arquivos são cópias deliberadas em vez de um só.
 *
 * `natureza: "sincrono"` (D16): há uma pessoa parada no wizard esperando a extração. Falha vira
 * `{ok:false, motivo}` com texto legível, nunca uma exceção crua — quem chama decide o que fazer
 * (aqui, `BadGatewayException` com a mesma mensagem de fallback manual que já existia).
 */
export class CnpjVisionExtractionError extends Error {}

const OPENAI_VISION_MODEL = "gpt-4o-mini";

export async function extractCnpjFromImage(
  gateway: GatewayOptions,
  imageBuffer: Buffer,
  mimeType: string,
): Promise<string | null> {
  const dataUri = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;

  const resultado = await chatViaGateway(
    gateway,
    {
      taskType: "sistema:ocr-cnpj",
      provider: "openai",
      model: OPENAI_VISION_MODEL,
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
    { agentKey: "sistema:ocr-cnpj", triggerType: "automation" },
  );

  if (!resultado.ok) throw new CnpjVisionExtractionError(resultado.motivo);

  const corpo = resultado.dados.providerResponse as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const raw = corpo?.choices?.[0]?.message?.content;
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { cnpj: string | null };
  return parsed.cnpj;
}
