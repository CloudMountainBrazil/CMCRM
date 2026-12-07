import { HttpException, type ExecutionContext } from "@nestjs/common";
import type { Kysely } from "kysely";
import type { Database } from "db";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { LicenseEnforcementGuard } from "../../src/modules/platform-operations/license-enforcement.guard.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * QA E2E 08/11/2026 (INT-022/INT-023) — `block_mode` da licença era só armazenado e exibido;
 * nenhum guard recusava nada a partir dele. Este teste é de INTEGRAÇÃO (bate no banco real de
 * teste, mesmo papel `cmcrm_app` que `LicenseEnforcementGuard` usa em produção via
 * `KYSELY_DB`); não sobe a app HTTP inteira (nem supertest) porque o próprio guard não depende
 * de rota nenhuma — só de `request.method`/`request.url`, que este teste fabrica diretamente.
 *
 * Guard NOVO por teste (nunca reaproveitado entre `it`s): ele cacheia `block_mode` por 30s
 * (mesmo TTL de `GlobalRateLimitGuard`), e um cache compartilhado entre testes leria o estado
 * do teste anterior.
 */
function ctx(method: string, url: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ method, url }) }),
  } as unknown as ExecutionContext;
}

async function esperaRecusa(
  promise: Promise<boolean>,
  codigoEsperado: "LICENSE_READ_ONLY" | "LICENSE_FULL_LOCKOUT" | "LICENSE_CHECK_UNAVAILABLE",
  statusEsperado = 403,
): Promise<HttpException> {
  try {
    await promise;
    expect.unreachable("deveria ter recusado com HttpException");
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    const http = err as HttpException;
    expect(http.getStatus()).toBe(statusEsperado);
    const body = http.getResponse() as { code?: string };
    expect(body.code).toBe(codigoEsperado);
    return http;
  }
  throw new Error("inalcançável");
}

/** `db` que delega ao real e, ligado `quebrado`, falha na consulta como um banco fora do ar. */
function dbQuebravel(): { db: Kysely<Database>; quebrar: (v: boolean) => void } {
  const real = getAppDb();
  let quebrado = false;
  const db = new Proxy(real, {
    get(alvo, prop) {
      if (prop === "selectFrom" && quebrado) {
        return () => {
          throw new Error("banco indisponível (simulado)");
        };
      }
      // `this` = o Kysely real: ele usa campos privados, que o Proxy não tem.
      const valor = Reflect.get(alvo, prop) as unknown;
      return typeof valor === "function" ? (valor as () => unknown).bind(alvo) : valor;
    },
  });
  return { db, quebrar: (v) => (quebrado = v) };
}

async function limparSingleton(): Promise<void> {
  await getMigratorDb()
    .deleteFrom("platform_installation_status")
    .where("id", "=", "singleton")
    .execute();
}

async function seedBlockMode(
  blockMode: "read_only" | "full_lockout" | null,
  opts?: {
    verified?: boolean;
    validUntil?: Date | null;
  },
): Promise<void> {
  await limparSingleton();
  await getMigratorDb()
    .insertInto("platform_installation_status")
    .values({
      id: "singleton",
      installation_id: "inst-qa-f1-int02",
      block_mode: blockMode,
      license_verified: opts?.verified ?? true,
      license_valid_until:
        opts?.validUntil === undefined
          ? new Date(Date.now() + 86_400_000).toISOString()
          : (opts.validUntil?.toISOString() ?? null),
      modules: JSON.stringify([]),
    })
    .execute();
}

describe("LicenseEnforcementGuard: block_mode da licença passa a ser aplicado (INT-022/INT-023)", () => {
  afterEach(async () => {
    await limparSingleton();
  });

  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("sem linha nenhuma (sem bloqueio): nada muda — GET e POST de negócio passam", async () => {
    const guard = new LicenseEnforcementGuard(getAppDb());
    await expect(guard.canActivate(ctx("GET", "/api/companies"))).resolves.toBe(true);
    await expect(guard.canActivate(ctx("POST", "/api/companies"))).resolves.toBe(true);
  });

  it("INT-022: read_only recusa POST de negócio com LICENSE_READ_ONLY, e permite o GET equivalente", async () => {
    await seedBlockMode("read_only");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await esperaRecusa(guard.canActivate(ctx("POST", "/api/companies")), "LICENSE_READ_ONLY");
    await expect(guard.canActivate(ctx("GET", "/api/companies"))).resolves.toBe(true);
  });

  it("read_only mantém a IA e a integração com o PreSales (D-PROXY-IA-SUSPENSA/D-INT-SUSPENSAO) — POST passa", async () => {
    await seedBlockMode("read_only");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await expect(
      guard.canActivate(ctx("POST", "/api/copilot/conversations/abc/messages")),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx("POST", "/api/presales/opportunities/op1/demands")),
    ).resolves.toBe(true);
  });

  it("read_only não isenta a execução automática da IA (ela faz a escrita do usuário) — bloqueio equivalente no job do worker", async () => {
    await seedBlockMode("read_only");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await esperaRecusa(
      guard.canActivate(ctx("POST", "/api/ai/autonomy/internal/automatic-executions")),
      "LICENSE_READ_ONLY",
    );
    await esperaRecusa(
      guard.canActivate(ctx("POST", "/api/ai/autonomy/automatic-executions")),
      "LICENSE_READ_ONLY",
    );
  });

  it("INT-023: full_lockout recusa GET de negócio com LICENSE_FULL_LOCKOUT, e login continua permitido", async () => {
    await seedBlockMode("full_lockout");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await esperaRecusa(guard.canActivate(ctx("GET", "/api/companies")), "LICENSE_FULL_LOCKOUT");
    await expect(guard.canActivate(ctx("POST", "/api/auth/login"))).resolves.toBe(true);
    await expect(guard.canActivate(ctx("GET", "/api/platform-operations/status"))).resolves.toBe(
      true,
    );
    await expect(
      guard.canActivate(ctx("POST", "/api/platform-operations/force-heartbeat")),
    ).resolves.toBe(true);
  });

  it("full_lockout derruba o par — IA e integração com PreSales também são negadas", async () => {
    await seedBlockMode("full_lockout");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await esperaRecusa(
      guard.canActivate(ctx("GET", "/api/copilot/conversations")),
      "LICENSE_FULL_LOCKOUT",
    );
    await esperaRecusa(
      guard.canActivate(ctx("GET", "/api/presales/status")),
      "LICENSE_FULL_LOCKOUT",
    );
  });

  it("block_mode de licença NÃO verificada é stale demais para confiar: sem enforcement", async () => {
    await seedBlockMode("full_lockout", { verified: false });
    const guard = new LicenseEnforcementGuard(getAppDb());

    await expect(guard.canActivate(ctx("GET", "/api/companies"))).resolves.toBe(true);
  });

  it("block_mode de licença VENCIDA também é stale demais para confiar: sem enforcement", async () => {
    await seedBlockMode("full_lockout", { validUntil: new Date("2020-01-01T00:00:00Z") });
    const guard = new LicenseEnforcementGuard(getAppDb());

    await expect(guard.canActivate(ctx("GET", "/api/companies"))).resolves.toBe(true);
  });

  it("S-INT-02: full_lockout derruba a porta do PreSales com 503 (não 403, o CMPCP só repete 5xx) e corpo do contrato", async () => {
    await seedBlockMode("full_lockout");
    const guard = new LicenseEnforcementGuard(getAppDb());

    for (const [m, u] of [
      ["POST", "/api/external/presales/v1/demandas"],
      ["GET", "/api/external/presales/v1/pair/verify"],
    ] as const) {
      const http = await esperaRecusa(guard.canActivate(ctx(m, u)), "LICENSE_FULL_LOCKOUT", 503);
      const body = http.getResponse() as { error?: string; retryAfterSeconds?: number };
      expect(body.error).toBe("license_full_lockout");
      expect(body.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it("S-INT-02: read_only mantém a porta do PreSales (decisão do dono, 08/11) — POST passa", async () => {
    await seedBlockMode("read_only");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await expect(
      guard.canActivate(ctx("POST", "/api/external/presales/v1/demandas")),
    ).resolves.toBe(true);
  });

  it("S-CRM-08: em read_only, a CONFIGURAÇÃO da IA é negada (org-settings, agente, promoção); a execução e o GET seguem", async () => {
    await seedBlockMode("read_only");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await esperaRecusa(
      guard.canActivate(ctx("PATCH", "/api/ai/org-settings")),
      "LICENSE_READ_ONLY",
    );
    await esperaRecusa(
      guard.canActivate(ctx("PATCH", "/api/ai/agents/sdr/settings")),
      "LICENSE_READ_ONLY",
    );
    await esperaRecusa(
      guard.canActivate(ctx("POST", "/api/ai/autonomy/promotions/send_email?x=1")),
      "LICENSE_READ_ONLY",
    );
    await expect(guard.canActivate(ctx("GET", "/api/ai/org-settings"))).resolves.toBe(true);
    await expect(guard.canActivate(ctx("POST", "/api/ai/agents/sdr/run"))).resolves.toBe(true);
    await expect(
      guard.canActivate(ctx("POST", "/api/copilot/conversations/abc/messages")),
    ).resolves.toBe(true);
  });

  it("S-CRM-08: erro na consulta é FAIL-CLOSED — 503 LICENSE_CHECK_UNAVAILABLE fora do ALWAYS_ALLOWED, e o erro não vira cache", async () => {
    await seedBlockMode(null);
    const { db, quebrar } = dbQuebravel();
    quebrar(true);
    const guard = new LicenseEnforcementGuard(db);

    await esperaRecusa(
      guard.canActivate(ctx("GET", "/api/companies")),
      "LICENSE_CHECK_UNAVAILABLE",
      503,
    );
    await esperaRecusa(
      guard.canActivate(ctx("POST", "/api/external/presales/v1/demandas")),
      "LICENSE_CHECK_UNAVAILABLE",
      503,
    );
    await expect(guard.canActivate(ctx("POST", "/api/auth/login"))).resolves.toBe(true);
    await expect(guard.canActivate(ctx("GET", "/api/health"))).resolves.toBe(true);
  });

  it("S-CRM-08: com banco fora, reutiliza o último modo bom por até 5 min; depois nega", async () => {
    await seedBlockMode("full_lockout");
    const { db, quebrar } = dbQuebravel();
    const guard = new LicenseEnforcementGuard(db);
    const agora = vi.spyOn(Date, "now");
    const em = (iso: string) => agora.mockReturnValue(new Date(iso).getTime());
    try {
      em("2026-12-07T12:00:00Z");
      await esperaRecusa(guard.canActivate(ctx("GET", "/api/companies")), "LICENSE_FULL_LOCKOUT");

      quebrar(true);
      em("2026-12-07T12:02:00Z"); // cache de 30 s vencido, valor bom de 2 min
      await esperaRecusa(guard.canActivate(ctx("GET", "/api/companies")), "LICENSE_FULL_LOCKOUT");

      em("2026-12-07T12:06:00Z"); // valor bom de 6 min: velho demais
      await esperaRecusa(
        guard.canActivate(ctx("GET", "/api/companies")),
        "LICENSE_CHECK_UNAVAILABLE",
        503,
      );

      quebrar(false);
      em("2026-12-07T12:06:10Z"); // banco volta, passa de FAILED_RETRY_MS
      await esperaRecusa(guard.canActivate(ctx("GET", "/api/companies")), "LICENSE_FULL_LOCKOUT");
    } finally {
      agora.mockRestore();
    }
  });
});
