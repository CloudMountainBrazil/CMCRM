import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import {
  closeTestDbConnections,
  limparContadoresDeLimite,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

const ISSUER = vi.hoisted(() => "https://cmiam.dev.cloudmountain.lan:9442");

// `IdentityController` lê a configuração direto do ambiente (`CMIAM_ISSUER` e mais cinco variáveis
// com arquivo de chave e pinos). A prova aqui é do predicado (papel + modo), não do parser da
// configuração, que tem teste próprio: só o emissor é substituído.
vi.mock("../../src/modules/cmiam-login/cmiam-login.config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/modules/cmiam-login/cmiam-login.config.js")>()),
  lerConfigDoAmbiente: () => ({ issuer: ISSUER }),
}));

/**
 * F5 do CMIaM (28b2c8cf): `GET /session` entrega `cmiamAdminUrl` só a `org_admin` e só em modo
 * `managed`. Mesmo padrão de `identity-session-capabilities.spec.ts` (JwtAuthGuard real).
 */
async function bootApp(): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      DbModule,
      AuthModule,
      IdentityModule,
      UsersTeamsModule,
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

async function definirSenha(userId: string, senha: string): Promise<void> {
  await getMigratorDb()
    .updateTable("users")
    .set({ password_hash: await hashPassword(senha) })
    .where("id", "=", userId)
    .execute();
}

async function setMode(orgId: string, mode: string): Promise<void> {
  await getMigratorDb()
    .insertInto("iam_integration")
    .values({ organization_id: orgId, integration_mode: mode, issuer: ISSUER })
    .onConflict((oc) => oc.column("organization_id").doUpdateSet({ integration_mode: mode }))
    .execute();
}

describe("GET /session: cmiamAdminUrl (F5 do CMIaM)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let membro: SyntheticUser;
  let app: NestFastifyApplication;
  const senhaAdmin = "Senha-Admin-F5#2026";
  const senhaMembro = "Senha-Membro-F5#2026";

  beforeEach(async () => {
    await limparContadoresDeLimite();
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("f5-session-cmiam-admin-url");
    admin = await createSyntheticUser(org, "admin@f5-admin-url.test", "org_admin");
    await definirSenha(admin.id, senhaAdmin);
    membro = await createSyntheticUser(org, "membro@f5-admin-url.test", "member");
    await definirSenha(membro.id, senhaMembro);
    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
    await getMigratorDb()
      .deleteFrom("iam_integration")
      .where("organization_id", "=", org.id)
      .execute();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  // O login por senha é feito fora de `managed` (lá a conta sem vínculo não entra); só então o modo
  // do caso é ligado e a sessão lida.
  async function sessao(
    email: string,
    senha: string,
    modo: string,
  ): Promise<{ cmiamAdminUrl: unknown }> {
    await setMode(org.id, "local");
    const login = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email, senha })
      .expect(200);
    await setMode(org.id, modo);
    const res = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .expect(200);
    return res.body;
  }

  it("org_admin em managed recebe CMIAM_ISSUER + /admin?look=cmcrm", async () => {
    expect((await sessao(admin.email, senhaAdmin, "managed")).cmiamAdminUrl).toBe(
      `${ISSUER}/admin?look=cmcrm`,
    );
  });

  it("quem não é org_admin recebe null, mesmo em managed", async () => {
    expect((await sessao(membro.email, senhaMembro, "managed")).cmiamAdminUrl).toBeNull();
  });

  it.each(["local", "preparing", "frozen"])(
    "org_admin fora de managed (%s) recebe null",
    async (modo) => {
      expect((await sessao(admin.email, senhaAdmin, modo)).cmiamAdminUrl).toBeNull();
    },
  );
});
