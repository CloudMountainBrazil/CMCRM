import { HttpException, type ExecutionContext } from "@nestjs/common";
import { afterAll, afterEach, describe, expect, it } from "vitest";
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
  codigoEsperado: "LICENSE_READ_ONLY" | "LICENSE_FULL_LOCKOUT",
): Promise<void> {
  try {
    await promise;
    expect.unreachable("deveria ter recusado com HttpException");
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    const http = err as HttpException;
    expect(http.getStatus()).toBe(403);
    const body = http.getResponse() as { code?: string };
    expect(body.code).toBe(codigoEsperado);
  }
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

  it("a rota interna do PreSales (external/presales/v1) nunca passa por este guard — contrato de máquina preservado", async () => {
    await seedBlockMode("full_lockout");
    const guard = new LicenseEnforcementGuard(getAppDb());

    await expect(
      guard.canActivate(ctx("POST", "/api/external/presales/v1/demandas")),
    ).resolves.toBe(true);
  });
});
