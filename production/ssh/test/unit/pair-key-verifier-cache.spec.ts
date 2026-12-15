import { describe, expect, it } from "vitest";
import { PairKeyVerifierService } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";

/** Piloto cloudflare (15/12/2026): estourar o teto do cache não pode zerar as chaves legítimas. */
describe("cache do verificador de par", () => {
  it("passando de 500 entradas, expulsa só a mais antiga", () => {
    const svc = new PairKeyVerifierService({} as never, {} as never);
    const v = { ok: false, status: 401, error: "e", message: "m" } as never;
    const guardar = (k: string) =>
      (svc as unknown as { guardar(k: string, v: unknown, t: number): void }).guardar(k, v, 60_000);
    const cache = (svc as unknown as { cache: Map<string, unknown> }).cache;
    guardar("legitima");
    for (let i = 0; i < 600; i++) guardar(`lixo-${i}`);
    expect(cache.size).toBeLessThanOrEqual(500);
    expect(cache.has("lixo-599")).toBe(true);
    expect(cache.has("lixo-100")).toBe(true);
    expect(cache.has("legitima")).toBe(false); // a mais antiga saiu, não o cache inteiro
  });
});
