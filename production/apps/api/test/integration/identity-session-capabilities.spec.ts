import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { CAPABILITY_KEYS } from "../../src/modules/permissions/capability.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-018 (QA F2, U-CRMA-18): `GET /session` não devolvia `capabilities` — o catálogo de
 * capacidades já era imposto de verdade pelos guards (`OrgAdminGuard`, `BusinessWriteGuard`...),
 * mas o front não tinha como saber de antemão o que o usuário logado pode fazer, então nenhum
 * menu/botão se condicionava (achado: Visualizador via botões de admin ativos que o servidor
 * recusava só DEPOIS do clique, com 403).
 *
 * Mesmo padrão de `auth-session-revocation.spec.ts`: `JwtAuthGuard` real (não sobrescrito) —
 * aqui a prova depende do token de verdade carregar o e-mail que `IdentityController` usa para
 * montar `user.capabilities`, então sobrescrever o guard provaria menos do que o caminho real.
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

async function login(
  app: NestFastifyApplication,
  email: string,
  senha: string,
): Promise<{ accessToken: string }> {
  const res = await request(app.getHttpServer())
    .post("/auth/login")
    .send({ email, senha })
    .expect(200);
  return { accessToken: res.body.accessToken };
}

async function definirSenhaDireta(userId: string, senha: string): Promise<void> {
  await getMigratorDb()
    .updateTable("users")
    .set({ password_hash: await hashPassword(senha) })
    .where("id", "=", userId)
    .execute();
}

describe("GET /session devolve capabilities do usuário logado (CMCRM-018)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let visualizador: SyntheticUser;
  let executivo: SyntheticUser;
  let app: NestFastifyApplication;
  const senhaAdmin = "Senha-Admin-C18#2026";
  const senhaVisualizador = "Senha-Visualizador-C18#2026";
  const senhaExecutivo = "Senha-Executivo-C18#2026";

  beforeAll(async () => {
    org = await createSyntheticOrg("cmcrm-018-session-capabilities");
    admin = await createSyntheticUser(org, "admin@cmcrm-018.test", "org_admin");
    await definirSenhaDireta(admin.id, senhaAdmin);

    visualizador = await createSyntheticUser(org, "visualizador@cmcrm-018.test", "member");
    await assignProfileBySlug(org, visualizador.id, "visualizador");
    await definirSenhaDireta(visualizador.id, senhaVisualizador);

    // `createSyntheticUser` já atribui "executivo-comercial" por padrão a todo member novo.
    executivo = await createSyntheticUser(org, "executivo@cmcrm-018.test", "member");
    await definirSenhaDireta(executivo.id, senhaExecutivo);

    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("org_admin recebe TODAS as capacidades do catálogo (papel estrutural, sem perfil)", async () => {
    const { accessToken } = await login(app, admin.email, senhaAdmin);
    const res = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(res.body.user.role).toBe("org_admin");
    expect(res.body.user.capabilities.sort()).toEqual([...CAPABILITY_KEYS].sort());
  });

  it("Visualizador recebe só a capacidade do próprio perfil (reports.view) — nunca business.write", async () => {
    const { accessToken } = await login(app, visualizador.email, senhaVisualizador);
    const res = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(res.body.user.role).toBe("member");
    expect(res.body.user.capabilities).toEqual(["reports.view"]);
  });

  it("member com perfil de escrita comercial recebe business.write/reports.view/sales_targets.write e as duas capacidades de dono da conta (Obra 1)", async () => {
    const { accessToken } = await login(app, executivo.email, senhaExecutivo);
    const res = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(res.body.user.capabilities.sort()).toEqual(
      [
        "business.write",
        "companies.owner.queue",
        "companies.owner.reassign",
        "reports.view",
        "sales_targets.write",
      ].sort(),
    );
  });

  it("Visualizador tenta convidar (ação de escrita só de org_admin) e recebe 403 REAL no servidor, não só front escondido", async () => {
    const { accessToken } = await login(app, visualizador.email, senhaVisualizador);
    const res = await request(app.getHttpServer())
      .post("/users/invite")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ email: "convidado-pelo-visualizador@cmcrm-018.test", name: "Convidado" })
      .expect(403);
    expect(res.body.message).toContain("Administrador");
  });
});
