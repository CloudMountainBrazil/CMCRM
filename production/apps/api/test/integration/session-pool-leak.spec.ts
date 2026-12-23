import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { createDb, createPool } from "db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { HealthModule } from "../../src/modules/health/health.module.js";
import { DbModule, KYSELY_DB } from "../../src/db/db.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

const ISSUER = vi.hoisted(() => "https://cmiam.dev.cloudmountain.lan:9442");
vi.mock("../../src/modules/cmiam-login/cmiam-login.config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/modules/cmiam-login/cmiam-login.config.js")>()),
  lerConfigDoAmbiente: () => ({ issuer: ISSUER }),
}));

/**
 * CRM2 (02/12/2026, DEMO1): na demo, 10 conexões do pool da API ficaram `idle in transaction`
 * (última query `select 1 as ok`, a do `GET /session`) por 2h03 e a API inteira pendurou.
 * Causa: `GET /session` chamava `readIntegrationMode(this.db)` DENTRO do `withTenant`, pedindo uma
 * segunda conexão enquanto segurava a primeira. Com `pool.max` requisições simultâneas, deadlock.
 *
 * O pool deste teste é PEQUENO (3) de propósito, para o defeito aparecer com poucas requisições:
 * sem a correção, 12 sessões concorrentes de `org_admin` em `managed` nunca terminam.
 */
const POOL_MAX = 3;

describe("GET /session concorrente não esgota o pool nem deixa idle in transaction (CRM2)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let app: NestFastifyApplication;
  let base: string;
  let token: string;
  const senha = "Senha-Admin-CRM2#2026";
  const appDb = createDb(createPool(process.env.APP_DATABASE_URL as string, POOL_MAX));

  async function idleInTransaction(): Promise<number> {
    const r = await getMigratorDb()
      .selectFrom("pg_stat_activity" as never)
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("state" as never, "=", "idle in transaction" as never)
      .where("datname" as never, "=", (await currentDb()) as never)
      .execute();
    return Number((r[0] as { n: string }).n);
  }
  async function currentDb(): Promise<string> {
    const { sql } = await import("kysely");
    const r = await sql<{ d: string }>`select current_database() as d`.execute(getMigratorDb());
    return r.rows[0]?.d as string;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("crm2-session-pool");
    admin = await createSyntheticUser(org, `admin-${Date.now()}@crm2-pool.test`, "org_admin");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(senha) })
      .where("id", "=", admin.id)
      .execute();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        IdentityModule,
        UsersTeamsModule,
        HealthModule,
      ],
    })
      .overrideProvider(KYSELY_DB)
      .useValue(appDb)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.listen({ port: 0, host: "127.0.0.1" });
    base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
    const login = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: admin.email, senha }),
    });
    token = ((await login.json()) as { accessToken: string }).accessToken;
    // O login é ANTES de virar `managed`: lá a conta sem vínculo não entra com senha.
    await getMigratorDb()
      .insertInto("iam_integration")
      .values({ organization_id: org.id, integration_mode: "managed", issuer: ISSUER })
      .onConflict((oc) => oc.column("organization_id").doUpdateSet({ integration_mode: "managed" }))
      .execute();
  });

  afterAll(async () => {
    await app.close();
    await appDb.destroy();
    await getMigratorDb()
      .deleteFrom("iam_integration")
      .where("organization_id", "=", org.id)
      .execute();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const session = (signal?: AbortSignal) =>
    fetch(`${base}/session`, { headers: { authorization: `Bearer ${token}` }, signal });

  it("12 sessões concorrentes (pool de 3): todas 200 e 0 idle in transaction depois", async () => {
    const res = await Promise.all(Array.from({ length: 12 }, () => session()));
    expect(res.map((r) => r.status)).toEqual(Array(12).fill(200));
    const body = (await res[0]?.json()) as { cmiamAdminUrl: string };
    expect(body.cmiamAdminUrl).toBe(`${ISSUER}/admin?look=cmcrm`);
    expect(await idleInTransaction()).toBe(0);
  });

  it("clientes que cancelam no meio, misturados a /health: o pool volta inteiro", async () => {
    const abort = new AbortController();
    const cancelados = Array.from({ length: 6 }, () => session(abort.signal).catch(() => null));
    const saudaveis = Array.from({ length: 6 }, () => session());
    const health = Array.from({ length: 20 }, () => fetch(`${base}/health`));
    setTimeout(() => abort.abort(), 5);
    const r = await Promise.all([...saudaveis, ...health]);
    expect(r.every((x) => x.status === 200)).toBe(true);
    await Promise.all(cancelados);
    expect(await idleInTransaction()).toBe(0);
    const depois = await Promise.all(Array.from({ length: 6 }, () => session()));
    expect(depois.map((x) => x.status)).toEqual(Array(6).fill(200));
  });
});
