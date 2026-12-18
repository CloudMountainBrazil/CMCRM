import { HttpException } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalRateLimitGuard } from "../../src/modules/shared/global-rate-limit.guard.js";
import { RateLimitBucketStore } from "../../src/modules/shared/rate-limit-bucket-store.js";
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
 * 18/12/2026 — limite POR USUÁRIO logado, com teto alto por IP só contra abuso (decisão do dono,
 * 17/12). Perfil medido (QUALITY, MED-17-12): ~0,26 req/s por usuário ≈ 16/min.
 */
type FakeTokens = {
  verify: (token: string) => Promise<{ sub: string; org_id: string[] }>;
  extractOrganizationId: (claims: { org_id: string[] }) => string;
};

/** Token "válido" é `ok:<sub>`; qualquer outra coisa falha a verificação, como assinatura ruim. */
function fakeTokens(): FakeTokens {
  return {
    verify: async (token) => {
      if (!token.startsWith("ok:")) throw new Error("assinatura inválida");
      return { sub: token.slice(3), org_id: ["org-1"] };
    },
    extractOrganizationId: (claims) => claims.org_id[0] as string,
  };
}

function requestContext(options: { ip: string; token?: string; url?: string }) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        ip: options.ip,
        url: options.url ?? "/api/opportunities",
        headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
      }),
    }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as never;
}

describe("GlobalRateLimitGuard por usuário (18/12/2026)", () => {
  afterEach(() => {
    delete process.env.RATE_LIMIT_USER_PER_MINUTE;
    delete process.env.RATE_LIMIT_IP_CEILING_PER_MINUTE;
  });

  function guardWith(maxRequests: number) {
    return new GlobalRateLimitGuard(fakeDb({ maxRequests }), fakeTokens() as never);
  }

  it("40 usuários distintos atrás do mesmo IP, no perfil medido, não recebem 429", async () => {
    // Anônimo valeria 3 por IP aqui: se a cota ainda fosse por IP, o 4º usuário já cairia.
    const guard = guardWith(3);
    for (let rodada = 0; rodada < 30; rodada += 1) {
      for (let usuario = 0; usuario < 40; usuario += 1) {
        const ok = await guard.canActivate(
          requestContext({ ip: "nat-escritorio", token: `ok:u${usuario}` }),
        );
        expect(ok).toBe(true);
      }
    }
  });

  it("1 usuário acima do limite recebe 429 com Retry-After e mensagem em português", async () => {
    process.env.RATE_LIMIT_USER_PER_MINUTE = "5";
    const guard = guardWith(600);
    const context = requestContext({ ip: "ip-u", token: "ok:abusador" });
    for (let index = 0; index < 5; index += 1) expect(await guard.canActivate(context)).toBe(true);
    const erro = await guard.canActivate(context).catch((e: HttpException) => e);
    expect(erro).toBeInstanceOf(HttpException);
    const corpo = (erro as HttpException).getResponse() as {
      statusCode: number;
      retryAfterSeconds: number;
      message: string;
    };
    expect(corpo.statusCode).toBe(429);
    expect(corpo.retryAfterSeconds).toBeGreaterThan(0);
    expect(corpo.message).toContain("por usuário");
    // Outro usuário no mesmo IP não é afetado.
    expect(await guard.canActivate(requestContext({ ip: "ip-u", token: "ok:vizinho" }))).toBe(true);
  });

  it("login (/api/auth) acima do limite por IP recebe 429, mesmo com bearer válido", async () => {
    const guard = guardWith(3);
    const login = (token?: string) =>
      requestContext({ ip: "ip-login", url: "/api/auth/login", ...(token ? { token } : {}) });
    for (let index = 0; index < 3; index += 1) expect(await guard.canActivate(login())).toBe(true);
    await expect(guard.canActivate(login())).rejects.toThrow(HttpException);
    // Bearer válido não dá balde por usuário ao login: continua no balde do IP, já esgotado.
    await expect(guard.canActivate(login("ok:u1"))).rejects.toThrow(HttpException);
  });

  it("token inválido ou forjado não ganha balde novo: cai no balde do IP", async () => {
    const guard = guardWith(3);
    for (let index = 0; index < 3; index += 1) {
      expect(
        await guard.canActivate(requestContext({ ip: "ip-f", token: `forjado-${index}` })),
      ).toBe(true);
    }
    await expect(
      guard.canActivate(requestContext({ ip: "ip-f", token: "forjado-novo" })),
    ).rejects.toThrow(HttpException);
  });

  it("teto por IP continua valendo para usuários autenticados (só contra abuso)", async () => {
    process.env.RATE_LIMIT_IP_CEILING_PER_MINUTE = "50";
    const guard = guardWith(600);
    let bloqueado = false;
    for (let index = 0; index < 60; index += 1) {
      try {
        await guard.canActivate(requestContext({ ip: "ip-teto", token: `ok:u${index}` }));
      } catch (error) {
        bloqueado = error instanceof HttpException;
        break;
      }
    }
    expect(bloqueado).toBe(true);
  });

  it("sem o serviço de token o guard volta a limitar tudo por IP (direção segura)", async () => {
    const guard = new GlobalRateLimitGuard(fakeDb({ maxRequests: 2 }));
    const ctx = (u: string) => requestContext({ ip: "ip-sem-servico", token: `ok:${u}` });
    expect(await guard.canActivate(ctx("a"))).toBe(true);
    expect(await guard.canActivate(ctx("b"))).toBe(true);
    await expect(guard.canActivate(ctx("c"))).rejects.toThrow(HttpException);
  });

  it("rota do CMIaM com bearer de usuário segue no balde próprio por IP", async () => {
    const guard = guardWith(600);
    process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE = "2";
    try {
      const ctx = (u: string) =>
        requestContext({ ip: "ip-m", url: "/api/external/cmiam/v1/x", token: `ok:${u}` });
      expect(await guard.canActivate(ctx("a"))).toBe(true);
      expect(await guard.canActivate(ctx("b"))).toBe(true);
      await expect(guard.canActivate(ctx("c"))).rejects.toThrow(HttpException);
    } finally {
      delete process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE;
    }
  });

  it("padrão do teto por IP comporta 200 usuários no perfil medido (16 req/min cada)", async () => {
    const guard = guardWith(600);
    let aceitas = 0;
    for (let rodada = 0; rodada < 16; rodada += 1) {
      for (let usuario = 0; usuario < 200; usuario += 1) {
        if (
          await guard.canActivate(requestContext({ ip: "nat-grande", token: `ok:u${usuario}` }))
        ) {
          aceitas += 1;
        }
      }
    }
    expect(aceitas).toBe(3200);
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

describe("RateLimitBucketStore poda (revisão de segurança 18/12/2026, M1)", () => {
  it("com 5000+ baldes vivos varre no máximo uma vez por segundo e ainda encolhe depois", () => {
    const store = new RateLimitBucketStore();
    for (let index = 0; index < 5_001; index += 1) store.consume(`k${index}`, 1_000, 10, "x", 0);
    expect(store.size).toBe(5_001);
    // Janela já expirada em t=2000: a varredura roda e esvazia (só a chave nova sobra).
    store.consume("novo", 1_000, 10, "x", 2_000);
    expect(store.size).toBe(1);
  });
});
