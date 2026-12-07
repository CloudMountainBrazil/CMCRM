import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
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

/**
 * AUD5 (03/12/2026) — login, refresh, logout e troca de senha LOCAIS deixam rastro em `audit_log`
 * (antes só o SSO gravava `auth.cmiam.*`). Prova ator, tenant, ação e alvo — e que senha, token e
 * refresh token nunca aparecem no registro.
 */
describe("AUD5: trilha do login local em audit_log", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  const senha = "Senha-Local-Da-Auditoria#2026";
  const senhaNova = "Outra-Senha-Local-Da-Auditoria#2027";

  const linhas = (action: string) =>
    getMigratorDb()
      .selectFrom("audit_log")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("action", "=", action)
      .execute();

  beforeEach(async () => {
    await limparContadoresDeLimite();
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("aud5-auth-local");
    user = await createSyntheticUser(org, "pessoa@aud5-auth-local.test", "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(senha) })
      .where("id", "=", user.id)
      .execute();
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuthModule, IdentityModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("senha errada grava auth.local.login_failed (sem ator, alvo = a conta)", async () => {
    await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: user.email, senha: "senha-errada-que-nao-pode-aparecer" })
      .expect(401);
    const l = await linhas("auth.local.login_failed");
    expect(l).toHaveLength(1);
    expect(l[0]!.entity_table).toBe("users");
    expect(l[0]!.entity_id).toBe(user.id);
    expect(l[0]!.actor_user_id).toBeNull();
    expect(JSON.stringify(l[0]!.changes)).not.toContain("senha-errada");
  });

  it("login, refresh, troca de senha e logout gravam ator, tenant, ação e alvo — sem segredo", async () => {
    const entrou = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: user.email, senha })
      .expect(200);
    const login = await linhas("auth.local.login");
    expect(login).toHaveLength(1);
    expect(login[0]).toMatchObject({
      actor_user_id: user.id,
      entity_table: "users",
      entity_id: user.id,
      organization_id: org.id,
    });

    const renovou = await request(app.getHttpServer())
      .post("/auth/refresh")
      .send({ refreshToken: entrou.body.refreshToken })
      .expect(200);
    expect((await linhas("auth.local.refresh"))[0]).toMatchObject({ actor_user_id: user.id });

    await request(app.getHttpServer())
      .post("/auth/change-password")
      .set("Authorization", `Bearer ${renovou.body.accessToken}`)
      .send({ senhaAtual: senha, senhaNova })
      .expect(204);
    const troca = await linhas("auth.local.password_set");
    expect(troca).toHaveLength(1);
    expect(troca[0]).toMatchObject({ actor_user_id: user.id, entity_id: user.id });

    const sessaoDepois = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: user.email, senha: senhaNova })
      .expect(200);
    await request(app.getHttpServer())
      .post("/auth/logout")
      .send({ refreshToken: sessaoDepois.body.refreshToken })
      .expect(204);
    expect((await linhas("auth.local.logout"))[0]).toMatchObject({
      actor_user_id: user.id,
      entity_id: user.id,
    });

    const tudo = JSON.stringify(
      await getMigratorDb()
        .selectFrom("audit_log")
        .select("changes")
        .where("organization_id", "=", org.id)
        .where("action", "like", "auth.local.%")
        .execute(),
    );
    for (const segredo of [
      senha,
      senhaNova,
      entrou.body.refreshToken,
      renovou.body.refreshToken,
      renovou.body.accessToken,
      sessaoDepois.body.refreshToken,
    ]) {
      expect(tudo).not.toContain(segredo);
    }
  });

  it("reapresentar refresh já rotacionado grava auth.local.refresh_reuse_detected", async () => {
    const a = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: user.email, senha: senhaNova })
      .expect(200);
    await request(app.getHttpServer())
      .post("/auth/refresh")
      .send({ refreshToken: a.body.refreshToken })
      .expect(200);
    await request(app.getHttpServer())
      .post("/auth/refresh")
      .send({ refreshToken: a.body.refreshToken })
      .expect(401);
    expect(await linhas("auth.local.refresh_reuse_detected")).toHaveLength(1);
  });
});
