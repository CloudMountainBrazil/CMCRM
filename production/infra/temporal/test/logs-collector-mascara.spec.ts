import { describe, expect, it } from "vitest";
import { coletarLogsRecentes } from "../src/platform/logs-collector.js";

/** Linha antiga do Loki (URL com query) não pode sair assim rumo ao CMSaaS. */
describe("coleta de logs mascara credencial", () => {
  it("mensagem, operação e rota saem sem segredo", async () => {
    const linha = JSON.stringify({
      body: "falha com x-pair-key: SEG-1",
      severity: "error",
      attributes: { request: { method: "GET", route: "/api/cb?code=SEG-2" } },
    });
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          data: { result: [{ stream: {}, values: [["1797000000000000000", linha]] }] },
        }),
      )) as typeof fetch;
    const coleta = await coletarLogsRecentes({ lokiUrl: "https://loki.invalido:3100", fetchImpl });
    expect(coleta.logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(coleta.logs)).not.toMatch(/SEG-/);
  });
});
