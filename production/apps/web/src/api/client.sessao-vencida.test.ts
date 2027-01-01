import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiGet, apiPost } from "./client.js";
import { uploadOpportunityVoiceNote } from "./meetings.js";
import { consumirAvisoDeEntrada, destinoDepoisDeEntrar } from "../auth/sessao.js";

const guardada = {
  access_token: "a",
  refresh_token: "r",
  expira_em: Date.now() + 3_600_000,
  usuario: { id: "u1", email: "u@exemplo.invalid", name: "U", role: "x", organizationId: "o" },
};

describe("sessão vencida no meio de um envio", () => {
  const assign = vi.fn();

  beforeEach(() => {
    window.sessionStorage.clear();
    window.sessionStorage.setItem("cmcrm.sessao", JSON.stringify(guardada));
    assign.mockReset();
    vi.stubGlobal("location", {
      pathname: "/app/opportunities/123",
      search: "?tab=presales",
      assign,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("vai ao login dizendo que não foi enviado e volta ao mesmo lugar", async () => {
    await expect(apiPost("/x", {})).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledWith("/login");
    expect(consumirAvisoDeEntrada()).toMatch(/não foi enviado/);
    expect(destinoDepoisDeEntrar("u1")).toBe("/app/opportunities/123?tab=presales");
    // Vale uma vez só.
    expect(destinoDepoisDeEntrar("u1")).toBe("/app");
  });

  it("o envio de arquivo fora do cliente comum segue a mesma regra", async () => {
    await expect(
      uploadOpportunityVoiceNote("123", new Blob(["x"]), "n.webm"),
    ).rejects.toMatchObject({ status: 401 });
    expect(assign).toHaveBeenCalledWith("/login");
    expect(consumirAvisoDeEntrada()).toMatch(/não foi enviado/);
  });

  it("leitura não fala em envio, e outra pessoa não herda o lugar", async () => {
    await expect(apiGet("/x")).rejects.toMatchObject({ status: 401 });
    expect(consumirAvisoDeEntrada()).toBe("Sua sessão venceu. Entre de novo para continuar.");
    expect(destinoDepoisDeEntrar("u2")).toBe("/app");
  });
});
