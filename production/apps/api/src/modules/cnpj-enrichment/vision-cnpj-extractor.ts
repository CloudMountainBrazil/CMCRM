/**
 * OCR real via visão da OpenAI (`gpt-4o-mini`, já a credencial de plataforma reaproveitada —
 * `OPENAI_API_KEY`, mesma usada por `ai-agents`/`embeddings`/`briefing`) — usado só quando o
 * documento enviado é uma IMAGEM (foto/scan sem camada de texto real, ex. `image/jpeg`,
 * `image/png`); para PDF com texto real (Cartão CNPJ oficial), `pdf-cnpj-extractor.ts` +
 * regex é preferido (determinístico, sem custo de IA — doc 00 §5 regra "nunca gastar uma
 * chamada de API à toa"). Resposta estruturada (`response_format: json_schema`) — nunca
 * texto livre reprocessado por regex frágil.
 */
export class CnpjVisionExtractionError extends Error {}

const OPENAI_VISION_MODEL = "gpt-4o-mini";
const VISION_TIMEOUT_MS = 30_000;

export async function extractCnpjFromImage(
  apiKey: string,
  imageBuffer: Buffer,
  mimeType: string,
): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
  try {
    const dataUri = `data:${mimeType};base64,${imageBuffer.toString("base64")}`;
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: OPENAI_VISION_MODEL,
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
      throw new CnpjVisionExtractionError(
        `OpenAI vision (extração de CNPJ) falhou: ${response.status} ${await response.text()}`,
      );
    }
    const body = (await response.json()) as {
      choices: Array<{ message: { content: string | null } }>;
    };
    const raw = body.choices[0]?.message.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cnpj: string | null };
    return parsed.cnpj;
  } finally {
    clearTimeout(timeout);
  }
}
