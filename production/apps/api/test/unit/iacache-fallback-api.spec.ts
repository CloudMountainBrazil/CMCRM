import { beforeEach, describe, expect, it, vi } from "vitest";

// `vi.fn` anexa um `.then` próprio a promessas rejeitadas e o vitest o relata como erro não tratado;
// a falha de leitura usa uma função comum, os demais casos o `vi.fn`.
const construirOfflineFallback = vi.fn();
let falhar: (() => Promise<never>) | null = null;
vi.mock("db", () => ({
  construirOfflineFallback: (...a: unknown[]) =>
    falhar ? falhar() : construirOfflineFallback(...a),
}));

import { opcoesOfflineDaApi } from "../../src/common/iacache-fallback.js";

/**
 * D17, contrato C1 §2b: as chamadas SÍNCRONAS da API (lead, PreSales, CNPJ por imagem) montam o
 * `offline` do gateway pelo mesmo `construirOfflineFallback` do worker. As regras (só status 0/5xx,
 * saldo, validade) são do `ai-gateway` e provadas em packages/ai-gateway/test/offline.spec.ts.
 */
describe("opcoesOfflineDaApi", () => {
  beforeEach(() => {
    construirOfflineFallback.mockReset();
    falhar = null;
  });

  it("com envelope utilizável: devolve { offline } para espalhar nas opções do gateway", async () => {
    const offline = { config: { version: 3 } };
    construirOfflineFallback.mockResolvedValue(offline);
    const db = {} as never;
    await expect(opcoesOfflineDaApi(db)).resolves.toEqual({ offline });
    expect(construirOfflineFallback).toHaveBeenCalledWith(db);
  });
  it("sem envelope (ou revogado/vencido): {} — comportamento D16 puro", async () => {
    construirOfflineFallback.mockResolvedValue(undefined);
    await expect(opcoesOfflineDaApi({} as never)).resolves.toEqual({});
  });
  it("falha ao ler o banco nunca derruba a chamada normal: {}", async () => {
    falhar = async () => {
      throw new Error("conexão perdida");
    };
    await expect(opcoesOfflineDaApi({} as never)).resolves.toEqual({});
  });
  it("nada da chave própria aparece no que o helper devolve quando não há envelope", async () => {
    construirOfflineFallback.mockResolvedValue(undefined);
    expect(JSON.stringify(await opcoesOfflineDaApi({} as never))).not.toContain("api_key");
  });
});
