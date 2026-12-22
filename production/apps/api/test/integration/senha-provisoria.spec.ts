import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { DbModule } from "../../src/db/db.module.js";
import {
  closeTestDbConnections,
  limparContadoresDeLimite,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** Senha provisória: prazo curto, uma entrada só, troca obrigatória (0169). */
describe("senha provisória", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let auth: AuthService;
  let n = 0;
  const provisoria = "Provisoria-De-Teste#2026";
  const nova = "Senha-Escolhida-Pela-Pessoa#2027";

  async function contaComProvisoria() {
    const user = await createSyntheticUser(org, `p${++n}@senha-provisoria.test`, "member");
    await auth.definirSenha(
      { organizationId: org.id },
      { id: user.id, organization_id: org.id },
      provisoria,
      { exigirTrocaDepois: true },
    );
    return user;
  }
  const envelhecer = (id: string) =>
    getMigratorDb()
      .updateTable("users")
      .set({ password_changed_at: new Date(Date.now() - 25 * 3_600_000).toISOString() })
      .where("id", "=", id)
      .execute();
  const entrar = (email: string, senha: string) =>
    request(app.getHttpServer()).post("/auth/login").send({ email, senha });
  const renovar = (refreshToken: string) =>
    request(app.getHttpServer()).post("/auth/refresh").send({ refreshToken });
  const trocar = (accessToken: string) =>
    request(app.getHttpServer())
      .post("/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ senhaAtual: provisoria, senhaNova: nova });

  beforeEach(async () => {
    await limparContadoresDeLimite();
  });
  beforeAll(async () => {
    org = await createSyntheticOrg("senha-provisoria");
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuthModule, IdentityModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    auth = app.get(AuthService);
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("vale uma entrada só, obriga a troca e a sessão não passa de 24 h", async () => {
    const user = await contaComProvisoria();
    const primeira = await entrar(user.email, provisoria).expect(200);
    expect(primeira.body.mustChangePassword).toBe(true);
    const renovada = await renovar(primeira.body.refreshToken).expect(200);
    const sessoes = await getMigratorDb()
      .selectFrom("user_sessions")
      .select("expires_at")
      .where("user_id", "=", user.id)
      .execute();
    for (const s of sessoes) {
      expect(new Date(s.expires_at).getTime()).toBeLessThanOrEqual(Date.now() + 24 * 3_600_000);
    }
    const segunda = await entrar(user.email, provisoria).expect(401);
    expect(segunda.body.message).toContain("Peça outra a quem administra");

    await trocar(renovada.body.accessToken).expect(204);
    const depois = await entrar(user.email, nova).expect(200);
    expect(depois.body.mustChangePassword).toBe(false);
    await entrar(user.email, nova).expect(200);
  });

  it("duas entradas ao mesmo tempo: só uma abre sessão", async () => {
    const user = await contaComProvisoria();
    const r = await Promise.all([entrar(user.email, provisoria), entrar(user.email, provisoria)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 401]);
  });

  it("vencida: não entra e a resposta diz como pedir outra; senha errada não revela nada", async () => {
    const user = await contaComProvisoria();
    await envelhecer(user.id);
    const vencida = await entrar(user.email, provisoria).expect(401);
    expect(vencida.body.message).toContain("Peça outra a quem administra");
    const errada = await entrar(user.email, "outra-senha-qualquer").expect(401);
    expect(errada.body.message).toBe("e-mail ou senha inválidos");
  });

  it("vencida depois de entrar: nem renova a sessão nem troca a senha", async () => {
    const user = await contaComProvisoria();
    const primeira = await entrar(user.email, provisoria).expect(200);
    await envelhecer(user.id);
    const troca = await trocar(primeira.body.accessToken);
    const renovacao = await renovar(primeira.body.refreshToken);
    expect([troca.status, renovacao.status]).toEqual([400, 401]);
  });

  it("senha nova do administrador reabre uma entrada, e não pode repetir a atual", async () => {
    const user = await contaComProvisoria();
    await entrar(user.email, provisoria).expect(200);
    const redefinir = (senha: string) =>
      auth.definirSenha(
        { organizationId: org.id },
        { id: user.id, organization_id: org.id },
        senha,
        { exigirTrocaDepois: true },
      );
    await expect(redefinir(provisoria)).rejects.toThrow();
    await redefinir("Outra-Provisoria-De-Teste#2026");
    await entrar(user.email, "Outra-Provisoria-De-Teste#2026").expect(200);
  });

  it("senha própria antiga (sem troca obrigatória) não é afetada", async () => {
    const user = await createSyntheticUser(org, "propria@senha-provisoria.test", "member");
    await auth.definirSenha(
      { organizationId: org.id },
      { id: user.id, organization_id: org.id },
      nova,
    );
    await envelhecer(user.id);
    const primeira = await entrar(user.email, nova);
    const segunda = await entrar(user.email, nova);
    expect([primeira.status, segunda.status]).toEqual([200, 200]);
  });
});
