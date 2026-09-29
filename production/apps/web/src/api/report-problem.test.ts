import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./client.js";
import { reportProblem } from "./report-problem.js";

vi.mock("../auth/sessao.js", () => ({
  getActiveUser: vi.fn().mockResolvedValue({ access_token: "token-de-teste" }),
}));

/**
 * B4b — achado de segurança do backend (B4a): `description`/`pageUrl`/`context` vão no CORPO
 * multipart, nunca em query string (query cai em log de acesso e de proxy ANTES da redação do
 * servidor rodar). Item AFIRMATIVO do aceite: prova que o cliente manda os campos no corpo.
 */
describe("reportProblem", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("envia description/pageUrl/context como campos do CORPO multipart, não na URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ confirmationCode: "ABC123" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await reportProblem({
      description: "a tela trava ao salvar",
      pageUrl: "https://cmcrm.exemplo/app/today",
      context: { navegador: "Chrome" },
    });

    expect(result).toEqual({ confirmationCode: "ABC123" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain("?");
    expect(url).not.toContain("description=");
    expect(init.body).toBeInstanceOf(FormData);
    const body = init.body as FormData;
    expect(body.get("description")).toBe("a tela trava ao salvar");
    expect(body.get("pageUrl")).toBe("https://cmcrm.exemplo/app/today");
    expect(body.get("context")).toBe(JSON.stringify({ navegador: "Chrome" }));
  });

  it("anexo opcional vai no campo de arquivo lido por readFieldsAndUpload", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ confirmationCode: "ABC123" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const screenshot = new File(["png"], "captura-de-tela.png", { type: "image/png" });

    await reportProblem({ description: "com anexo", screenshot });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = init.body as FormData;
    expect(body.get("file")).toBe(screenshot);
  });

  it("propaga a falha do backend como ApiError, sem travar o chamador", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => ({ message: "envio indisponível" }),
      }),
    );

    await expect(reportProblem({ description: "erro" })).rejects.toBeInstanceOf(ApiError);
  });
});
