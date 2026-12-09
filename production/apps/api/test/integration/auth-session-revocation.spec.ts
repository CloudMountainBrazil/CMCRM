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
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-040 (QA E2E 08/11/2026): `JwtAuthGuard.verify()` só conferia assinatura/iss/aud/exp —
 * nunca consultava `user_sessions`, então um access token sobrevivia ao logout e à troca de
 * senha até o próprio `exp` chegar.
 *
 * Diferente de `users-teams.spec.ts`/`audit-trail*.spec.ts`, este arquivo NÃO sobrescreve
 * `JwtAuthGuard`: o guard real precisa estar no meio do caminho para provar a correção
 * (CMCRM-002/CMCRM-004 continuam cobertos nos arquivos deles, com o guard sobrescrito — não é
 * o escopo aqui). Por isso um app SÓ (`AuthModule` + `IdentityModule` + `UsersTeamsModule` numa
 * mesma `Test.createTestingModule`), nunca dois: a correção depende de `AuthService` e
 * `JwtAuthGuard` compartilharem o MESMO singleton de `SessionRevocationCache` (ver aquele
 * arquivo) — exatamente como os dois compartilham o mesmo processo em produção. Dois apps
 * nestjs nesta suíte seriam dois containers de DI, cada um com seu próprio cache, e a segunda
 * metade do teste (redefinição pelo admin) passaria por acidente teria de confiar só no TTL.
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
): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await request(app.getHttpServer())
    .post("/auth/login")
    .send({ email, senha })
    .expect(200);
  return { accessToken: res.body.accessToken, refreshToken: res.body.refreshToken };
}

async function definirSenhaDireta(userId: string, senha: string): Promise<void> {
  await getMigratorDb()
    .updateTable("users")
    .set({ password_hash: await hashPassword(senha) })
    .where("id", "=", userId)
    .execute();
}

describe("JwtAuthGuard: token antigo é recusado depois de logout/troca de senha (CMCRM-040)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let app: NestFastifyApplication;
  const senha = "Senha-Real-Da-Sessao#2026";
  const senhaDoAdmin = "Senha-Do-Admin-Real#2026";

  beforeAll(async () => {
    org = await createSyntheticOrg("cmcrm-040-session-revocation");
    admin = await createSyntheticUser(org, "admin@cmcrm-040.test", "org_admin");
    await definirSenhaDireta(admin.id, senhaDoAdmin);
    app = await bootApp();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("GET /session com o access token antigo devolve 401 depois do logout", async () => {
    const alvo = await createSyntheticUser(org, "logout@cmcrm-040.test", "member");
    await definirSenhaDireta(alvo.id, senha);

    const { accessToken, refreshToken } = await login(app, alvo.email, senha);

    // Sanidade: o token É aceito antes do logout — sem isto, um 401 depois não provaria nada.
    await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    await request(app.getHttpServer()).post("/auth/logout").send({ refreshToken }).expect(204);

    // A afirmação central desta unidade: o MESMO access token, que `exp` ainda não venceu,
    // para de ser aceito porque a sessão (`sid`) que o emitiu foi revogada.
    const res = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(401);
    expect(res.body.message).toBeTruthy();
  });

  it("GET /session com o access token antigo devolve 401 depois de um administrador redefinir a senha", async () => {
    const alvo = await createSyntheticUser(org, "redefinida@cmcrm-040.test", "member");
    await definirSenhaDireta(alvo.id, senha);

    const { accessToken } = await login(app, alvo.email, senha);
    const { accessToken: tokenDoAdmin } = await login(app, admin.email, senhaDoAdmin);

    await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    // Admin redefine a senha de `alvo` — diferente de `trocarPropriaSenha`, este caminho não tem
    // sessão própria para preservar: TODAS as sessões de `alvo`, inclusive esta, devem cair.
    await request(app.getHttpServer())
      .post(`/users/${alvo.id}/redefinir-senha`)
      .set("Authorization", `Bearer ${tokenDoAdmin}`)
      .send({})
      .expect(201);

    const res = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(401);
    expect(res.body.message).toBeTruthy();
  });

  it("GET /auth/password-policy (SessaoPendenteGuard) com o access token antigo devolve 401 depois do logout — achado novo, mesma classe do CMCRM-040", async () => {
    const alvo = await createSyntheticUser(org, "sessao-pendente@cmcrm-040.test", "member");
    await definirSenhaDireta(alvo.id, senha);

    const { accessToken, refreshToken } = await login(app, alvo.email, senha);

    // Sanidade: SessaoPendenteGuard aceita o token antes do logout.
    await request(app.getHttpServer())
      .get("/auth/password-policy")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    await request(app.getHttpServer()).post("/auth/logout").send({ refreshToken }).expect(204);

    // A mesma sessão revogada que já derrubava `JwtAuthGuard` (GET /session, teste acima)
    // também derruba `SessaoPendenteGuard` agora — antes desta correção, esta rota continuava
    // aceitando o token revogado até o `exp` chegar sozinho.
    const res = await request(app.getHttpServer())
      .get("/auth/password-policy")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(401);
    expect(res.body.message).toBeTruthy();
  });

  it("A-NEW-04: depois de desativar o usuário, token, refresh e login dizem ACCOUNT_DISABLED (não 'sessão encerrada')", async () => {
    const alvo = await createSyntheticUser(org, "desativado@cmcrm-a-new-04.test", "member");
    await definirSenhaDireta(alvo.id, senha);
    const { accessToken, refreshToken } = await login(app, alvo.email, senha);
    const { accessToken: tokenDoAdmin } = await login(app, admin.email, senhaDoAdmin);

    await request(app.getHttpServer())
      .post(`/users/${alvo.id}/deactivate`)
      .set("Authorization", `Bearer ${tokenDoAdmin}`)
      .send({})
      .expect(201);

    const mensagem = "Sua conta foi desativada. Fale com o administrador da sua empresa.";
    const comToken = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(401);
    expect(comToken.body).toMatchObject({ code: "ACCOUNT_DISABLED", message: mensagem });

    const pendente = await request(app.getHttpServer())
      .get("/auth/password-policy")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(401);
    expect(pendente.body).toMatchObject({ code: "ACCOUNT_DISABLED" });

    const renovar = await request(app.getHttpServer())
      .post("/auth/refresh")
      .send({ refreshToken })
      .expect(401);
    expect(renovar.body).toMatchObject({ code: "ACCOUNT_DISABLED", message: mensagem });

    const entrar = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: alvo.email, senha })
      .expect(401);
    expect(entrar.body).toMatchObject({ code: "ACCOUNT_DISABLED", message: mensagem });

    // Sessão encerrada por logout continua genérica: sem `code`.
    const outro = await createSyntheticUser(org, "logout2@cmcrm-a-new-04.test", "member");
    await definirSenhaDireta(outro.id, senha);
    const sessao = await login(app, outro.email, senha);
    await request(app.getHttpServer())
      .post("/auth/logout")
      .send({ refreshToken: sessao.refreshToken })
      .expect(204);
    const generica = await request(app.getHttpServer())
      .get("/session")
      .set("Authorization", `Bearer ${sessao.accessToken}`)
      .expect(401);
    expect(generica.body.code).toBeUndefined();
  });
});
