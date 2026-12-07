import { HttpException } from "@nestjs/common";
import { afterAll, describe, expect, it } from "vitest";
import {
  RateLimitCountersService,
  hashChave,
} from "../../src/modules/auth/rate-limit-counters.service.js";
import { RefreshRateLimitGuard } from "../../src/modules/auth/refresh-rate-limit.guard.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * CRM-D (S-DLT-01): o teto do `POST /auth/refresh` mora no banco, não na memória do processo — duas
 * instâncias do guard (duas réplicas) dividem o mesmo contador, e a recusa traz `Retry-After`.
 */
function contexto(ip: string, refreshToken: unknown, cabecalhos: Record<string, string>) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ ip, body: { refreshToken } }),
      getResponse: () => ({
        header: (nome: string, valor: string) => {
          cabecalhos[nome] = valor;
        },
      }),
    }),
  } as never;
}

describe("RefreshRateLimitGuard: contador compartilhado (CRM-D, S-DLT-01)", () => {
  const guardA = new RefreshRateLimitGuard(new RateLimitCountersService(getAppDb()));
  const guardB = new RefreshRateLimitGuard(new RateLimitCountersService(getAppDb()));
  const usados: string[] = [];

  afterAll(async () => {
    await getMigratorDb().deleteFrom("rate_limit_counters").where("key", "in", usados).execute();
    await closeTestDbConnections();
  });

  it("duas instâncias dividem o contador do token: a 6ª chamada (na outra réplica) é 429 com Retry-After", async () => {
    const token = "tok-crm-d-compartilhado";
    usados.push(hashChave(token), "ip-crm-d-a");
    const cab: Record<string, string> = {};
    for (let i = 0; i < 3; i += 1) {
      expect(await guardA.canActivate(contexto("ip-crm-d-a", token, cab))).toBe(true);
    }
    for (let i = 0; i < 2; i += 1) {
      expect(await guardB.canActivate(contexto("ip-crm-d-a", token, cab))).toBe(true);
    }
    const erro = await guardB
      .canActivate(contexto("ip-crm-d-a", token, cab))
      .catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(HttpException);
    expect((erro as HttpException).getStatus()).toBe(429);
    expect(Number(cab["Retry-After"])).toBeGreaterThan(0);
  });

  it("NAT: 100 tokens diferentes do mesmo IP passam (teto por IP é 120/min), o token novo também", async () => {
    usados.push("ip-crm-d-nat");
    for (let i = 0; i < 100; i += 1) {
      const token = `tok-nat-${i}`;
      usados.push(hashChave(token));
      expect(await guardA.canActivate(contexto("ip-crm-d-nat", token, {}))).toBe(true);
    }
    expect(await guardB.canActivate(contexto("ip-crm-d-nat", "tok-nat-novo", {}))).toBe(true);
    usados.push(hashChave("tok-nat-novo"));
  });

  it("corpo sem refreshToken só consome o balde do IP, sem lançar", async () => {
    usados.push("ip-crm-d-sem-token");
    for (let i = 0; i < 10; i += 1) {
      expect(await guardA.canActivate(contexto("ip-crm-d-sem-token", undefined, {}))).toBe(true);
    }
  });
});
