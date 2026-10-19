import { gerarTextoViaGateway, type GatewayOptions } from "ai-gateway";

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
 *
 * Fase 5 (P5-2A) — convertido de `chat` para `generate-json`, mesma conversão e mesmo motivo de
 * `cnpj-vision.ts` (worker): a curadoria escolhe `anthropic/claude-sonnet-5-5` para
 * `sistema:ocr-cnpj`, e o corpo no dialeto NATIVO da OpenAI (`image_url` + `response_format:
 * json_schema`) que esta chamada montava não atravessava a rota `chat` sem tradução — 502 contra
 * a Anthropic. `generate-json` passou a usar Structured Outputs nativo do provedor
 * (`output_config.format: {type:"json_schema", schema}`, aceito pelos 5 modelos Anthropic do
 * catálogo, incluindo `sonnet-5-5`), o que destrava pedir um schema ESTRITO sem precisar do
 * dialeto de um provedor específico. `files`/`schema` são agnósticos no contrato do proxy — ele
 * traduz para quem a curadoria escolher.
 */
export class CnpjVisionExtractionError extends Error {}

export async function extractCnpjFromImage(
  gateway: GatewayOptions,
  imageBuffer: Buffer,
  mimeType: string,
): Promise<string | null> {
  const resultado = await gerarTextoViaGateway(
    gateway,
    {
      taskType: "sistema:ocr-cnpj",
      prompt:
        "Esta imagem é um documento oficial brasileiro (Cartão CNPJ, comprovante de inscrição ou similar). Extraia SOMENTE o número de CNPJ (14 dígitos) que aparece no documento. Se não conseguir identificar um CNPJ real na imagem, responda com cnpj null.",
      json: true,
      files: [{ mimeType, base64Data: imageBuffer.toString("base64") }],
      schema: {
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
    { agentKey: "sistema:ocr-cnpj", triggerType: "automation" },
  );

  if (!resultado.ok) throw new CnpjVisionExtractionError(resultado.motivo);

  if (!resultado.dados.text) return null;
  const parsed = JSON.parse(resultado.dados.text) as { cnpj: string | null };
  return parsed.cnpj;
}
