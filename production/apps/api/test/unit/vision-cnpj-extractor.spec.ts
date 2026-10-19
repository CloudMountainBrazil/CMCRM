import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractCnpjFromImage,
  CnpjVisionExtractionError,
} from "../../src/modules/cnpj-enrichment/vision-cnpj-extractor.js";
import type { GatewayOptions } from "ai-gateway";

/**
 * Fase 4 do doc 14 (D11) — o SEXTO caminho de saída de IA do CMCRM, achado ao medir o §4 antes
 * de rotear os outros cinco. Diferente de `infra/temporal/src/ai/cnpj-vision.ts` (o worker, com
 * organização real): este roda SÍNCRONO no wizard de Setup, antes de existir organização —
 * `natureza: "sincrono"` (D16), então uma falha do CMSaaS vira `{ok:false}` no gateway e
 * `CnpjVisionExtractionError` aqui, nunca uma exceção crua que derrubaria o wizard sem mensagem.
 *
 * Zero teste cobria este arquivo antes desta fase — nem a versão antiga (chamada direta à
 * OpenAI), nem esta.
 *
 * Fase 5 (P5-2A) — atualizado para o contrato de `generate-json` (texto + schema Structured
 * Outputs), depois da conversão que tirou `chat`/`response_format`/`image_url` daqui.
 */

const gateway: GatewayOptions = {
  baseUrl: "https://saasmanager-01",
  apiKey: "chave-de-teste",
  natureza: "sincrono",
};

function proxyResponse(cnpj: string | null): Response {
  return new Response(
    JSON.stringify({
      success: true,
      text: JSON.stringify({ cnpj }),
      input_tokens: 500,
      output_tokens: 10,
      billed_cost_usd: 0.002,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("extractCnpjFromImage (apps/api — caminho síncrono do wizard de Setup)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("extrai o CNPJ real da resposta do proxy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => proxyResponse("11222333000181")),
    );
    const cnpj = await extractCnpjFromImage(gateway, Buffer.from("imagem-fake"), "image/jpeg");
    expect(cnpj).toBe("11222333000181");
  });

  it("devolve null quando o modelo não identifica um CNPJ, sem inventar um", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => proxyResponse(null)),
    );
    const cnpj = await extractCnpjFromImage(gateway, Buffer.from("imagem-fake"), "image/jpeg");
    expect(cnpj).toBeNull();
  });

  it("vai por generate-json, sem provider/model (P5-2A) — a escolha é da curadoria do CMSaaS", async () => {
    const fetchMock = vi.fn(async () => proxyResponse("11222333000181"));
    vi.stubGlobal("fetch", fetchMock);
    await extractCnpjFromImage(gateway, Buffer.from("imagem-fake"), "image/jpeg");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/\/generate-json$/);
    const envelope = JSON.parse(String(init.body)) as {
      task_type: string;
      provider?: string;
      model?: string;
      files: { mime_type: string; base64_data: string }[];
      schema: { name: string; strict: boolean };
    };
    expect(envelope.task_type).toBe("sistema:ocr-cnpj");
    expect(envelope).not.toHaveProperty("provider");
    expect(envelope).not.toHaveProperty("model");
    expect(envelope.files).toHaveLength(1);
    expect(envelope.files[0]?.mime_type).toBe("image/jpeg");
    expect(envelope.schema.strict).toBe(true);
  });

  it("D16 síncrono: falha do CMSaaS vira CnpjVisionExtractionError com mensagem legível, nunca uma exceção crua", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: false,
              code: "provider_error",
              message: "credencial inválida",
            }),
            { status: 401 },
          ),
      ),
    );
    await expect(
      extractCnpjFromImage(gateway, Buffer.from("imagem-fake"), "image/jpeg"),
    ).rejects.toBeInstanceOf(CnpjVisionExtractionError);
  });
});
