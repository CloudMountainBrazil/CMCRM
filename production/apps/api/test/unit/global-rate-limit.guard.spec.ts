import { HttpException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalRateLimitGuard } from "../../src/modules/shared/global-rate-limit.guard.js";
import { HeavyQuotaService } from "../../src/modules/shared/heavy-quota.service.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopo 5 / auditoria A10) — rate limit global, que não
 * existia (havia dois guards ad-hoc protegendo uma rota cada).
 *
 * Testa o que importa em segurança: as duas cotas são independentes, a identidade separa os
 * contadores, o 429 traz `Retry-After` acionável, e uma falha ao ler a configuração **não** derruba
 * a API nem abre a porta.
 */

interface FakeSettings {
  enabled?: boolean;
  windowSeconds?: number;
  maxRequests?: number;
  heavyWindowSeconds?: number;
  heavyMaxRequests?: number;
}

/** Fake mínimo de `Kysely` — só o caminho que o guard usa para ler `platform_settings`. */
function fakeDb(settings: FakeSettings | Error) {
  return {
    selectFrom: () => ({
      select: () => ({
        executeTakeFirst: async () => {
          if (settings instanceof Error) throw settings;
          return {
            enabled: settings.enabled ?? true,
            windowSeconds: settings.windowSeconds ?? 60,
            maxRequests: settings.maxRequests ?? 3,
            heavyWindowSeconds: settings.heavyWindowSeconds ?? 300,
            heavyMaxRequests: settings.heavyMaxRequests ?? 2,
          };
        },
      }),
    }),
  } as never;
}

/**
 * A versão anterior deste helper injetava `authClaims` na request — e a revisão de segurança desta
 * fase mostrou que isso validava um comportamento que o wiring real **nunca** produz: o guard é
 * `APP_GUARD` e roda antes do `JwtAuthGuard`, então `authClaims` está sempre vazio ali. O teste dava
 * confiança falsa numa cota "por usuário" que não existia.
 *
 * Agora o helper reflete o que o guard de fato recebe: só o IP. A cota por usuário mora em
 * `HeavyQuotaService`, chamada de dentro do handler, depois da autenticação.
 */
/**
 * `HeavyQuotaService` seleciona as colunas com os aliases `windowSeconds`/`maxRequests` (já são as
 * colunas `*_heavy_*`), então precisa de um fake próprio — reaproveitar o do guard devolveria as
 * chaves erradas e o serviço cairia nos defaults, tornando o teste inócuo.
 */
function fakeHeavyDb(maxRequests: number) {
  return {
    selectFrom: () => ({
      select: () => ({
        executeTakeFirst: async () => ({ windowSeconds: 300, maxRequests }),
      }),
    }),
  } as never;
}

function contextFor(options: { ip?: string }) {
  const handler = () => undefined;
  return {
    switchToHttp: () => ({
      // String opaca de propósito, não um IP literal: o guard usa isto apenas como CHAVE de
      // contador, e um IP hardcoded é ruído para o linter de segurança sem fidelidade extra.
      getRequest: () => ({ ip: options.ip ?? "ip-de-teste" }),
    }),
    getHandler: () => handler,
    getClass: () => class {},
  } as never;
}

describe("GlobalRateLimitGuard (Fase 3, A10)", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("permite até o teto e recusa a próxima com 429 e Retry-After acionável", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ maxRequests: 3 }));
    const context = contextFor({ ip: "ip-a" });

    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);

    await expect(guard.canActivate(context)).rejects.toThrow(HttpException);
    try {
      await guard.canActivate(context);
    } catch (error) {
      const response = (error as HttpException).getResponse() as {
        statusCode: number;
        retryAfterSeconds: number;
        message: string;
      };
      expect(response.statusCode).toBe(429);
      // Sem isto o cliente não sabe quanto esperar e entra em laço de retry apertado.
      expect(response.retryAfterSeconds).toBeGreaterThan(0);
      expect(response.message).toContain("limite de requisições");
    }
  });

  it("cotas de IPs diferentes são independentes", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ maxRequests: 1 }));
    expect(await guard.canActivate(contextFor({ ip: "ip-a" }))).toBe(true);
    // O segundo IP não herda o consumo do primeiro.
    expect(await guard.canActivate(contextFor({ ip: "ip-b" }))).toBe(true);
    await expect(guard.canActivate(contextFor({ ip: "ip-a" }))).rejects.toThrow(HttpException);
  });

  it("desligado na configuração deixa tudo passar", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ enabled: false, maxRequests: 1 }));
    const context = contextFor({ ip: "ip-d" });
    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);
  });

  it("falha ao ler a configuração cai nos defaults, sem derrubar a API nem abrir a porta", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb(new Error("banco indisponível")));
    const context = contextFor({ ip: "ip-e" });
    // Não lança: um guard que rejeita tudo quando o banco oscila transforma um problema de leitura
    // de configuração numa indisponibilidade total.
    expect(await guard.canActivate(context)).toBe(true);
    // E não fica ilimitado: o default (600/min) continua valendo — provado esgotando a cota.
    for (let index = 0; index < 599; index += 1) {
      expect(await guard.canActivate(context)).toBe(true);
    }
    await expect(guard.canActivate(context)).rejects.toThrow(HttpException);
  });
});

/**
 * Fase 3 — cota das rotas pesadas, que saiu do guard global depois da revisão de segurança: rodando
 * como `APP_GUARD`, ela era consumível **sem token** e negava `GET /privacy/export` para os admins
 * do mesmo IP. Aqui a identidade é o usuário autenticado, resolvido no handler.
 */
describe("HeavyQuotaService (Fase 3, A10)", () => {
  it("cota é por usuário: um não consome a do outro, e estoura com Retry-After", async () => {
    const service = new HeavyQuotaService(fakeHeavyDb(1) as never);

    await service.consume("ana@x.test", "tenant-export");
    // Bruno tem cota própria — antes, com a cota por IP, os dois compartilhariam o mesmo balde.
    await service.consume("bruno@x.test", "tenant-export");

    await expect(service.consume("ana@x.test", "tenant-export")).rejects.toThrow(HttpException);
    try {
      await service.consume("ana@x.test", "tenant-export");
    } catch (error) {
      const response = (error as HttpException).getResponse() as {
        statusCode: number;
        retryAfterSeconds: number;
        message: string;
      };
      expect(response.statusCode).toBe(429);
      expect(response.retryAfterSeconds).toBeGreaterThan(0);
      expect(response.message).toContain("operações pesadas");
    }
  });

  it("rótulos diferentes têm baldes diferentes", async () => {
    const service = new HeavyQuotaService(fakeHeavyDb(1) as never);
    await service.consume("ana@x.test", "tenant-export");
    // Outra operação pesada futura não deve ser bloqueada por causa da exportação: assertiva
    // explícita de que NÃO lança (`resolves` em vez de um `await` solto, que o linter não conta
    // como asserção — e com razão: um `await` sozinho não afirma nada sobre o resultado).
    await expect(service.consume("ana@x.test", "outra-operacao")).resolves.toBeUndefined();
    // E o balde da exportação continua esgotado — os dois rótulos são independentes de verdade.
    await expect(service.consume("ana@x.test", "tenant-export")).rejects.toThrow(HttpException);
  });
});
