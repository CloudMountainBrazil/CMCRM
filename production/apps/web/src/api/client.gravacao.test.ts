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

  it("LOTE24: a chave da criação vai no cabeçalho; chaves diferentes não se juntam", async () => {
    const fetch = vi.fn((_url: string, _init?: RequestInit) => resposta());
    vi.stubGlobal("fetch", fetch);
    await Promise.all([apiPost("/x", { a: 1 }, "k1"), apiPost("/x", { a: 1 }, "k2")]);
    expect(fetch.mock.calls.map((c) => new Headers(c[1]!.headers).get("Idempotency-Key"))).toEqual([
      "k1",
      "k2",
    ]);
  });
});
