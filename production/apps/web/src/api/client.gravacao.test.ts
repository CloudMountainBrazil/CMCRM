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

import { apiPatch, apiPost } from "./client.js";

const resposta = () => Promise.resolve(new Response("{}"));

describe("LOTE23: dois cliques, um pedido de gravação", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("iguais em andamento viram um; depois de respondido, grava de novo", async () => {
    const fetch = vi.fn(resposta);
    vi.stubGlobal("fetch", fetch);
    await Promise.all([apiPatch("/x", { a: 1 }), apiPatch("/x", { a: 1 })]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await apiPatch("/x", { a: 1 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("corpo, caminho ou método diferente não se juntam", async () => {
    const fetch = vi.fn(resposta);
    vi.stubGlobal("fetch", fetch);
    await Promise.all([
      apiPatch("/x", { a: 1 }),
      apiPatch("/x", { a: 2 }),
      apiPatch("/y", { a: 1 }),
      apiPost("/x", { a: 1 }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
