import { HttpException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GlobalRateLimitGuard,
  HEAVY_ROUTE_METADATA,
} from "../../src/modules/shared/global-rate-limit.guard.js";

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

function contextFor(options: { identity?: string; heavy?: boolean }) {
  const handler = () => undefined;
  if (options.heavy) Reflect.defineMetadata(HEAVY_ROUTE_METADATA, true, handler);
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        authClaims: options.identity ? { sub: options.identity } : undefined,
        // String opaca de propósito, não um IP literal: o guard só usa isto como CHAVE de
        // contador quando não há sessão, e um IP hardcoded em teste é ruído para o linter de
        // segurança sem trazer nenhuma fidelidade extra.
        ip: options.identity ?? "ip-de-teste",
      }),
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
    const context = contextFor({ identity: "user-a" });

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

  it("cotas de identidades diferentes são independentes", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ maxRequests: 1 }));
    expect(await guard.canActivate(contextFor({ identity: "user-a" }))).toBe(true);
    // O segundo usuário não herda o consumo do primeiro — contar tudo junto puniria uma
    // organização inteira pelo comportamento de uma pessoa.
    expect(await guard.canActivate(contextFor({ identity: "user-b" }))).toBe(true);
    await expect(guard.canActivate(contextFor({ identity: "user-a" }))).rejects.toThrow(
      HttpException,
    );
  });

  it("cota PESADA é separada da normal: gastar a normal não bloqueia a pesada, e vice-versa", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ maxRequests: 1, heavyMaxRequests: 1 }));

    // Gasta a cota normal.
    expect(await guard.canActivate(contextFor({ identity: "user-c" }))).toBe(true);
    await expect(guard.canActivate(contextFor({ identity: "user-c" }))).rejects.toThrow(
      HttpException,
    );

    // A rota pesada do MESMO usuário ainda tem cota própria — os dois contadores não se somam.
    expect(await guard.canActivate(contextFor({ identity: "user-c", heavy: true }))).toBe(true);
    // E, gasta, recusa com a mensagem da cota pesada (não a genérica).
    try {
      await guard.canActivate(contextFor({ identity: "user-c", heavy: true }));
      throw new Error("deveria ter recusado");
    } catch (error) {
      const response = (error as HttpException).getResponse() as { message: string };
      expect(response.message).toContain("operações pesadas");
    }
  });

  it("desligado na configuração deixa tudo passar", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ enabled: false, maxRequests: 1 }));
    const context = contextFor({ identity: "user-d" });
    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);
    expect(await guard.canActivate(context)).toBe(true);
  });

  it("falha ao ler a configuração cai nos defaults, sem derrubar a API nem abrir a porta", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb(new Error("banco indisponível")));
    const context = contextFor({ identity: "user-e" });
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
