import { UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SessionRevocationCache,
  TETO_ENTRADAS,
} from "../../src/modules/auth/session-revocation-cache.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";

/**
 * AUD-CMCRM-001 — o Map de `SessionRevocationCache` não pode crescer sem limite, sem afrouxar a
 * revogação: revogada só sai depois da validade do access token, e o teto nunca a expulsa antes.
 */
const TTL_TOKEN_S = 15 * 60;
const PRAZO_REVOGADO_MS = TTL_TOKEN_S * 1000 + 60_000;

function novoCache(): SessionRevocationCache {
  return new SessionRevocationCache({ validadeEmSegundos: TTL_TOKEN_S });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("SessionRevocationCache — limite de memória", () => {
  it("revogada continua recusada dentro do prazo e sai só depois dele", () => {
    const cache = novoCache();
    cache.marcarRevogado("s1");
    vi.advanceTimersByTime(PRAZO_REVOGADO_MS - 1);
    expect(cache.estaRevogado("s1")).toBe(true);
    vi.advanceTimersByTime(2);
    expect(cache.estaRevogado("s1")).toBeUndefined();
    expect(cache.tamanho).toBe(0);
  });

  it("válida segue com TTL de 5 s", () => {
    const cache = novoCache();
    cache.lembrarValido("s1");
    vi.advanceTimersByTime(4_999);
    expect(cache.estaRevogado("s1")).toBe(false);
    vi.advanceTimersByTime(2);
    expect(cache.estaRevogado("s1")).toBeUndefined();
  });

  it("teto estourado expulsa válidas e NUNCA revogada dentro do prazo", () => {
    const cache = novoCache();
    for (let i = 0; i < 50; i += 1) cache.marcarRevogado(`rev-${i}`);
    for (let i = 0; i < TETO_ENTRADAS + 2_000; i += 1) cache.lembrarValido(`val-${i}`);
    for (let i = 0; i < 50; i += 1) expect(cache.estaRevogado(`rev-${i}`)).toBe(true);
    expect(cache.tamanho).toBeLessThanOrEqual(TETO_ENTRADAS + 256);
  });

  it("só revogadas dentro do prazo: o Map passa do teto (nenhuma é expulsa)", () => {
    const cache = novoCache();
    const n = TETO_ENTRADAS + 600;
    for (let i = 0; i < n; i += 1) cache.marcarRevogado(`rev-${i}`);
    expect(cache.tamanho).toBe(n);
    expect(cache.estaRevogado("rev-0")).toBe(true);
  });

  it("recolhe o sid que nunca mais é lido (varredura na escrita)", () => {
    const cache = novoCache();
    for (let i = 0; i < 100; i += 1) cache.lembrarValido(`antigo-${i}`);
    for (let i = 0; i < 20; i += 1) cache.marcarRevogado(`rev-antigo-${i}`);
    vi.advanceTimersByTime(PRAZO_REVOGADO_MS + 1);
    // nenhuma leitura dos antigos: só escritas novas disparam a varredura
    for (let i = 0; i < 300; i += 1) cache.lembrarValido(`novo-${i}`);
    expect(cache.tamanho).toBeLessThanOrEqual(300);
    expect(cache.estaRevogado("antigo-0")).toBeUndefined();
  });

  it("tamanho fica limitado depois de N rotações de refresh", () => {
    const cache = novoCache();
    // 100 mil rotações ao longo de ~28 min: cada uma revoga o sid velho e valida o novo
    for (let i = 0; i < 100_000; i += 1) {
      cache.marcarRevogado(`velho-${i}`);
      cache.lembrarValido(`novo-${i}`);
      vi.advanceTimersByTime(17);
    }
    // revogadas vivas ≈ prazo/17ms-por-rotação (limite pela validade do token), não 100 mil
    const vivas = Math.ceil(PRAZO_REVOGADO_MS / 17) + 1;
    expect(cache.tamanho).toBeLessThanOrEqual(vivas + 256 + 300);
    expect(cache.tamanho).toBeLessThan(100_000);
  });
});

describe("JwtAuthGuard com revogada expulsa do cache", () => {
  it("segue recusando pela consulta ao banco", async () => {
    const cache = novoCache();
    cache.marcarRevogado("sid-1");
    vi.advanceTimersByTime(PRAZO_REVOGADO_MS + 1);
    expect(cache.estaRevogado("sid-1")).toBeUndefined();

    const consultas: string[] = [];
    const db = {
      selectFrom: (t: string) => {
        consultas.push(t);
        return {
          select: () => ({
            where: () => ({
              executeTakeFirst: async () => ({ revoked_at: "2026-11-28T11:00:00Z" }),
            }),
          }),
        };
      },
    };
    const tokens = {
      verify: async () => ({ sid: "sid-1", sub: "u1" }),
      extractOrganizationId: () => "org-1",
    };
    const guard = new JwtAuthGuard(
      tokens as never,
      { revogadaPorDesativacao: async () => false } as never,
      db as never,
      cache,
    );
    const ctx = {
      switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: "Bearer x" } }) }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(consultas).toEqual(["user_sessions"]);
    // e a resposta volta a ser lembrada
    expect(cache.estaRevogado("sid-1")).toBe(true);
  });
});
