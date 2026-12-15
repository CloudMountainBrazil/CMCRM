import { HttpException, type ExecutionContext } from "@nestjs/common";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { LicenseEnforcementGuard } from "../../src/modules/platform-operations/license-enforcement.guard.js";
import { GlobalRateLimitGuard } from "../../src/modules/shared/global-rate-limit.guard.js";
import { closeTestDbConnections, getAppDb, getMigratorDb } from "../helpers/test-db.js";

/**
 * F3 do CMIaM, onda 1 — duas exigências do doc 03 §4:
 *  - `/api/external/cmiam` **e** `/api/auth/cmiam` isentas da licença (`ALWAYS_ALLOWED`): só a
 *    primeira não basta, porque `start` e `callback` são POST e seriam barrados em `read_only`;
 *  - limite PRÓPRIO no `GlobalRateLimitGuard`, em balde separado da cota normal.
 */
function ctx(method: string, url: string, ip = "ip-de-teste"): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ method, url, ip }) }),
  } as unknown as ExecutionContext;
}

async function seedBlockMode(blockMode: "read_only" | "full_lockout"): Promise<void> {
  await getMigratorDb()
    .deleteFrom("platform_installation_status")
    .where("id", "=", "singleton")
    .execute();
  await getMigratorDb()
    .insertInto("platform_installation_status")
    .values({
      id: "singleton",
      installation_id: "inst-cmiam-f3",
      block_mode: blockMode,
      license_verified: true,
      license_valid_until: new Date(Date.now() + 86_400_000).toISOString(),
      modules: JSON.stringify([]),
    })
    .execute();
}

describe("licença: as duas rotas do CMIaM ficam fora do bloqueio", () => {
  afterEach(async () => {
    await getMigratorDb()
      .deleteFrom("platform_installation_status")
      .where("id", "=", "singleton")
      .execute();
  });

  it.each(["read_only", "full_lockout"] as const)(
    "em %s, POST em /api/external/cmiam e /api/auth/cmiam passa",
    async (modo) => {
      await seedBlockMode(modo);
      const guard = new LicenseEnforcementGuard(getAppDb());
      for (const url of [
        "/api/external/cmiam",
        "/api/external/cmiam/users/provision",
        "/api/auth/cmiam/start",
        "/api/auth/cmiam/callback?code=x&state=y",
        "/api/auth/cmiam/backchannel-logout",
      ]) {
        await expect(guard.canActivate(ctx("POST", url)), `${modo} ${url}`).resolves.toBe(true);
      }
    },
  );

  it("a isenção não alcança vizinhos: /api/auth/cmiam-x e /api/companies seguem barrados em read_only", async () => {
    await seedBlockMode("read_only");
    const guard = new LicenseEnforcementGuard(getAppDb());
    await expect(guard.canActivate(ctx("POST", "/api/companies"))).rejects.toBeInstanceOf(
      HttpException,
    );
    await expect(guard.canActivate(ctx("POST", "/api/auth/cmiam-x"))).rejects.toBeInstanceOf(
      HttpException,
    );
  });
});

describe("GlobalRateLimitGuard: limite próprio das rotas do CMIaM", () => {
  const anterior = {
    machine: process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE,
    auth: process.env.CMIAM_AUTH_RATE_LIMIT_PER_MINUTE,
  };
  afterAll(async () => {
    if (anterior.machine === undefined) delete process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE;
    else process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE = anterior.machine;
    if (anterior.auth === undefined) delete process.env.CMIAM_AUTH_RATE_LIMIT_PER_MINUTE;
    else process.env.CMIAM_AUTH_RATE_LIMIT_PER_MINUTE = anterior.auth;
    await closeTestDbConnections();
  });

  it("a porta de máquina e o login único têm baldes distintos do normal, e entre si", async () => {
    process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE = "2";
    process.env.CMIAM_AUTH_RATE_LIMIT_PER_MINUTE = "3";
    const guard = new GlobalRateLimitGuard(getAppDb());

    // esgota o da porta de máquina (2) ...
    await guard.canActivate(ctx("POST", "/api/external/cmiam/x"));
    await guard.canActivate(ctx("POST", "/api/external/cmiam/x"));
    await expect(guard.canActivate(ctx("POST", "/api/external/cmiam/x"))).rejects.toMatchObject({
      status: 429,
    });

    // ... e nem o login único, nem a cota normal da interface sentem
    await expect(guard.canActivate(ctx("POST", "/api/auth/cmiam/start"))).resolves.toBe(true);
    await expect(guard.canActivate(ctx("GET", "/api/companies"))).resolves.toBe(true);

    // o login único tem o próprio teto (3)
    await guard.canActivate(ctx("POST", "/api/auth/cmiam/start"));
    await guard.canActivate(ctx("POST", "/api/auth/cmiam/start"));
    await expect(guard.canActivate(ctx("POST", "/api/auth/cmiam/start"))).rejects.toMatchObject({
      status: 429,
    });

    // outro IP tem balde próprio
    await expect(guard.canActivate(ctx("POST", "/api/external/cmiam/x", "outro-ip"))).resolves.toBe(
      true,
    );
  });

  it("limite inválido na variável cai no padrão (300 e 120), nunca em 0", async () => {
    process.env.CMIAM_MACHINE_RATE_LIMIT_PER_MINUTE = "0";
    process.env.CMIAM_AUTH_RATE_LIMIT_PER_MINUTE = "abc";
    const guard = new GlobalRateLimitGuard(getAppDb());
    for (let i = 0; i < 120; i += 1) {
      await guard.canActivate(ctx("POST", "/api/auth/cmiam/start", "ip-padrao"));
    }
    await expect(
      guard.canActivate(ctx("POST", "/api/auth/cmiam/start", "ip-padrao")),
    ).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < 300; i += 1) {
      await guard.canActivate(ctx("POST", "/api/external/cmiam/x", "ip-padrao"));
    }
    await expect(
      guard.canActivate(ctx("POST", "/api/external/cmiam/x", "ip-padrao")),
    ).rejects.toMatchObject({ status: 429 });
  });
});
