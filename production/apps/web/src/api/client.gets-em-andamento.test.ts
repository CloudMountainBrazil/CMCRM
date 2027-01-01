import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth/sessao.js", () => ({
  getActiveUser: () => Promise.resolve(null),
  epocaDaSessao: () => 0,
  esquecerSessao: vi.fn(),
  registrarContaDesativada: vi.fn(),
  registrarSessaoVencida: vi.fn(),
  registrarEnvioPerdido: vi.fn(),
  CODIGO_CONTA_DESATIVADA: "ACCOUNT_DISABLED",
}));

import { apiGet, apiPost } from "./client.js";

const resposta = (corpo: unknown) => Promise.resolve(new Response(JSON.stringify(corpo)));

describe("GETs iguais em andamento", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("viram um pedido só, com cópia para cada um; depois de respondido, pede de novo", async () => {
    const fetch = vi.fn(() => resposta([1]));
    vi.stubGlobal("fetch", fetch);
    const [a, b] = await Promise.all([apiGet<number[]>("/x"), apiGet<number[]>("/x")]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    await apiGet("/x");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("gravação no meio: a releitura não pega carona no pedido anterior", async () => {
    const fetch = vi.fn(() => resposta({}));
    vi.stubGlobal("fetch", fetch);
    const antes = apiGet("/x");
    const gravacao = apiPost("/x", {});
    const depois = apiGet("/x");
    await Promise.all([antes, gravacao, depois]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
