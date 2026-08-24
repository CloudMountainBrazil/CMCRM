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
      provider_response: { choices: [{ message: { content: JSON.stringify({ cnpj }) } }] },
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

  it("a chamada usa o schema fechado — o proxy transporta o corpo nativo intacto", async () => {
    const fetchMock = vi.fn(async () => proxyResponse("11222333000181"));
    vi.stubGlobal("fetch", fetchMock);
    await extractCnpjFromImage(gateway, Buffer.from("imagem-fake"), "image/jpeg");

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    const envelope = JSON.parse(String(init?.body)) as {
      body: { response_format: { json_schema: { strict: boolean } } };
      provider: string;
      model: string;
    };
    expect(envelope.provider).toBe("openai");
    expect(envelope.body.response_format.json_schema.strict).toBe(true);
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
