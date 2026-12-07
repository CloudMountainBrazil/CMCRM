import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet } from "./client.js";

vi.mock("../auth/sessao.js", () => ({
  getActiveUser: vi.fn().mockResolvedValue({ access_token: "token-de-teste" }),
  esquecerSessao: vi.fn(),
}));

/**
 * CRM-F3: o corpo é o que a API devolve HOJE para quem precisa trocar a senha (o `JwtAuthGuard`
 * lança `{statusCode, code, message}`; o filtro global devolve o `code` na allowlist). O cliente
 * leva a pessoa à tela de senha por esse `code`.
 */
describe("client: 403 PASSWORD_CHANGE_REQUIRED", () => {
  const assign = vi.fn();
  afterEach(() => {
    vi.unstubAllGlobals();
    assign.mockReset();
  });

  function stub(caminho: string) {
    vi.stubGlobal("window", { location: { pathname: caminho, assign } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({
          statusCode: 403,
          message: "é preciso definir uma senha nova antes de continuar",
          code: "PASSWORD_CHANGE_REQUIRED",
        }),
      }),
    );
  }

  it("redireciona para /senha", async () => {
    stub("/app/today");
    await expect(apiGet("/companies")).rejects.toMatchObject({ status: 403 });
    expect(assign).toHaveBeenCalledWith("/senha");
  });

  it("não redireciona de dentro de /senha (sem laço)", async () => {
    stub("/senha");
    await expect(apiGet("/companies")).rejects.toMatchObject({ status: 403 });
    expect(assign).not.toHaveBeenCalled();
  });
});
