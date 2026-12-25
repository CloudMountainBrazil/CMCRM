import { describe, expect, it, vi } from "vitest";
import { fetchCmsaasUsageSummary } from "../../src/modules/billing/cmsaas-usage.client.js";

describe("consumo faturado com o CMSaaS fora", () => {
  it("a mensagem da tela não leva a exceção crua", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const resultado = await fetchCmsaasUsageSummary(
      { baseUrl: "https://x.invalid", apiKey: "k" },
      "user",
    );
    vi.unstubAllGlobals();
    expect(resultado).toMatchObject({
      ok: false,
      message: "Não foi possível falar com o CMSaaS para ler o consumo faturado.",
    });
  });
});
