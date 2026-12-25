import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet, apiPost } from "./client.js";

afterEach(() => vi.unstubAllGlobals());

const responder = (status: number, corpo: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify(corpo), { status })),
  );

describe("erro que a pessoa entende", () => {
  it.each([
    [500, { message: "Internal server error" }, /Não foi possível salvar: o servidor falhou/],
    [500, {}, /Não foi possível salvar: o servidor falhou/],
    [403, { message: "Forbidden resource" }, /Seu perfil não permite/],
    [400, { message: "informe o nome" }, /informe o nome/],
  ])("%s ao gravar", async (status, corpo, frase) => {
    responder(status, corpo);
    await expect(apiPost("/companies", {})).rejects.toThrow(frase);
  });

  it("sem rede, ao carregar", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(apiGet("/companies")).rejects.toThrow(/sem conexão com o servidor/);
  });
});
