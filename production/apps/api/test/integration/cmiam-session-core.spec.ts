import { randomUUID } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { hashPassword } from "../../src/modules/auth/password-hash.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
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
 * F3 do CMIaM, M2-1 — o NÚCLEO DE SESSÃO do login central (doc 01 §7.1 e §8; análise B itens 3 a 5).
 *
 * Prova, contra o banco de teste e os controllers reais:
 *  1. conta GERIDA (organização `managed` + vínculo ativo) é recusada no login local com o corpo
 *     IDÊNTICO ao de senha errada; `local`/`preparing`/vínculo congelado seguem entrando;
 *  2. `precisaTrocarSenha` devolve `false` para conta gerida, `change-password` é recusado (409) e
 *     o mesmo pedido numa conta local continua valendo (204);
 *  3. `abrirSessaoCmiam`: JWT com `sid` = id da linha local (nunca o central), `cmiam_sid` gravado,
 *     usuário de outra organização recusado, `refresh()` copia o `cmiam_sid`, e
 *     `revogarPorCmiamSid` derruba a sessão NO ATO (cache do guard invalidado);
 *  4. conta mestre: só entra com senha local dentro da janela de emergência aberta.
 */
const RECUSA = { statusCode: 401, message: "e-mail ou senha inválidos" };
const SENHA = "Senha-Gerida-Teste-2026#";

function sidDoToken(accessToken: string): string {
  const payload = JSON.parse(Buffer.from(accessToken.split(".")[1]!, "base64url").toString());
  return payload.sid as string;
}

describe("M2-1: núcleo de sessão do login central", () => {
  let app: NestFastifyApplication;
  let auth: AuthService;
  let org: SyntheticOrg;
  let outraOrg: SyntheticOrg;
  let mestreOrg: SyntheticOrg;

  beforeAll(async () => {
    org = await createSyntheticOrg("m21-sessao");
    outraOrg = await createSyntheticOrg("m21-sessao-outra");
    mestreOrg = await createSyntheticOrg("m21-sessao-mestre");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DbModule,
        AuthModule,
        IdentityModule,
        UsersTeamsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    auth = app.get(AuthService);
  });

  afterAll(async () => {
    await app.close();
    for (const o of [org, outraOrg, mestreOrg]) await deleteSyntheticOrg(o.id);
    await closeTestDbConnections();
  });

  async function usuarioComSenha(
    o: SyntheticOrg,
    email: string,
    papel: "org_admin" | "member" = "member",
  ): Promise<SyntheticUser> {
    const u = await createSyntheticUser(o, email, papel);
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(SENHA) })
      .where("id", "=", u.id)
      .execute();
    return u;
  }

  async function modo(o: SyntheticOrg, integration_mode: string, janelaMin?: number) {
    await getMigratorDb()
      .deleteFrom("iam_integration")
      .where("organization_id", "=", o.id)
      .execute();
    await getMigratorDb()
      .insertInto("iam_integration")
      .values({
        organization_id: o.id,
        integration_mode,
        emergency_window_until:
          janelaMin === undefined ? null : new Date(Date.now() + janelaMin * 60_000).toISOString(),
      })
      .execute();
  }

  async function vincular(o: SyntheticOrg, u: SyntheticUser, status = "active") {
    await getMigratorDb()
      .insertInto("iam_account_link")
      .values({
        organization_id: o.id,
        account_link_id: randomUUID(),
        local_user_id: u.id,
        external_id: randomUUID(),
        status,
      })
      .execute();
  }

  const login = (email: string, senha: string) =>
    request(app.getHttpServer()).post("/auth/login").send({ email, senha });

  it("conta gerida: login local recusado com corpo idêntico ao de senha errada; local intacto", async () => {
    const gerida = await usuarioComSenha(org, "gerida@m21.test");
    const livre = await usuarioComSenha(org, "livre@m21.test");
    await vincular(org, gerida);

    // Sem linha em iam_integration (= local): entra, como sempre.
    await login(gerida.email, SENHA).expect(200);

    await modo(org, "managed");
    const errada = await login(livre.email, "senha-errada-qualquer").expect(401);
    const recusada = await login(gerida.email, SENHA).expect(401);
    expect(recusada.body).toMatchObject(RECUSA);
    expect(recusada.body).toEqual(errada.body); // MESMO corpo, byte a byte.
    expect(recusada.headers["content-type"]).toBe(errada.headers["content-type"]);

    // Decisão "a" (22/12/2026): em `managed` a conta SEM vínculo também perde a senha local.
    await login(livre.email, SENHA).expect(401);

    // preparing e frozen não recusam; em managed, vínculo congelado recusa como os demais.
    await modo(org, "preparing");
    await login(gerida.email, SENHA).expect(200);
    await modo(org, "frozen");
    await login(gerida.email, SENHA).expect(200);
    await modo(org, "managed");
    await getMigratorDb()
      .updateTable("iam_account_link")
      .set({ status: "frozen" })
      .where("local_user_id", "=", gerida.id)
      .execute();
    await login(gerida.email, SENHA).expect(401);
  });

  it("conta gerida: precisaTrocarSenha=false e change-password recusado; fora de managed a conta troca normalmente", async () => {
    await modo(org, "managed");
    const gerida = await usuarioComSenha(org, "gerida-troca@m21.test");
    const local = await usuarioComSenha(org, "local-troca@m21.test");
    await vincular(org, gerida);
    await getMigratorDb()
      .updateTable("users")
      // o produto sempre grava a data junto: sem ela a provisória nasce vencida
      .set({ must_change_password: true, password_changed_at: new Date().toISOString() })
      .where("id", "in", [gerida.id, local.id])
      .execute();

    const dadosGerida = await auth.lerUsuario({ organizationId: org.id }, gerida.id);
    const dadosLocal = await auth.lerUsuario({ organizationId: org.id }, local.id);
    expect(await auth.precisaTrocarSenha({ organizationId: org.id }, dadosGerida!)).toBe(false);

    const sessaoGerida = await auth.abrirSessaoCmiam(gerida.id, org.id, `sid-${randomUUID()}`);
    expect(sessaoGerida.mustChangePassword).toBe(false);
    const recusa = await request(app.getHttpServer())
      .post("/auth/change-password")
      .set("authorization", `Bearer ${sessaoGerida.accessToken}`)
      .send({ senhaAtual: SENHA, senhaNova: "Outra-Senha-Valida-2026#x" })
      .expect(409);
    expect(recusa.body.code).toBe("MANAGED_BY_CMIAM");

    await modo(org, "preparing");
    expect(await auth.precisaTrocarSenha({ organizationId: org.id }, dadosLocal!)).toBe(true);
    const sessaoLocal = (await login(local.email, SENHA).expect(200)).body;
    expect(sessaoLocal.mustChangePassword).toBe(true);
    await request(app.getHttpServer())
      .post("/auth/change-password")
      .set("authorization", `Bearer ${sessaoLocal.accessToken}`)
      .send({ senhaAtual: SENHA, senhaNova: "Outra-Senha-Valida-2026#x" })
      .expect(204);
  });

  it("sessão por cmiam_sid: aberta com sid local, renovada com cmiam_sid copiado e revogada no ato", async () => {
    await modo(org, "managed");
    const alvo = await usuarioComSenha(org, "central@m21.test");
    await vincular(org, alvo);
    const sidCentral = `sid-central-${randomUUID()}`;
    const db = getMigratorDb();

    const aberta = await auth.abrirSessaoCmiam(alvo.id, org.id, sidCentral, {
      userAgent: "m21-teste",
    });
    const sidLocal = sidDoToken(aberta.accessToken);
    expect(sidLocal).not.toBe(sidCentral); // o sid central NUNCA vai para o JWT.
    const linha = await db
      .selectFrom("user_sessions")
      .select(["id", "user_id", "organization_id", "cmiam_sid"])
      .where("id", "=", sidLocal)
      .executeTakeFirstOrThrow();
    expect(linha).toMatchObject({
      user_id: alvo.id,
      organization_id: org.id,
      cmiam_sid: sidCentral,
    });
    await request(app.getHttpServer())
      .get("/session")
      .set("authorization", `Bearer ${aberta.accessToken}`)
      .expect(200);

    // refresh() copia cmiam_sid para a linha nova.
    const renovada = (
      await request(app.getHttpServer())
        .post("/auth/refresh")
        .send({ refreshToken: aberta.refreshToken })
        .expect(200)
    ).body;
    const sidRenovado = sidDoToken(renovada.accessToken);
    expect(sidRenovado).not.toBe(sidLocal);
    const nova = await db
      .selectFrom("user_sessions")
      .select("cmiam_sid")
      .where("id", "=", sidRenovado)
      .executeTakeFirstOrThrow();
    expect(nova.cmiam_sid).toBe(sidCentral);

    // Uma sessão de OUTRO sid central não é tocada.
    const outra = await auth.abrirSessaoCmiam(alvo.id, org.id, `sid-outro-${randomUUID()}`);

    expect(await auth.revogarPorCmiamSid(org.id, sidCentral)).toBe(1); // só a renovada: a antiga já rotacionou.
    await request(app.getHttpServer())
      .get("/session")
      .set("authorization", `Bearer ${renovada.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .get("/session")
      .set("authorization", `Bearer ${outra.accessToken}`)
      .expect(200);
    const revogada = await db
      .selectFrom("user_sessions")
      .select(["revoked_at", "revoked_reason"])
      .where("id", "=", sidRenovado)
      .executeTakeFirstOrThrow();
    expect(revogada.revoked_at).not.toBeNull();
    expect(revogada.revoked_reason).toBe("logout-central");
    expect(await auth.revogarPorCmiamSid(org.id, sidCentral)).toBe(0); // idempotente.
  });

  it("refresh x back-channel: o sid já encerrado recusa a renovação e nenhuma sessão nova sobrevive", async () => {
    const alvo = await usuarioComSenha(org, "corrida-sid@m21.test");
    const sid = `sid-encerrado-${randomUUID()}`;
    const aberta = await auth.abrirSessaoCmiam(alvo.id, org.id, sid);
    // O back-channel grava o sid ANTES de revogar: este é o instante entre os dois passos.
    await getMigratorDb()
      .insertInto("iam_ended_sid")
      .values({ organization_id: org.id, sid })
      .execute();

    await request(app.getHttpServer())
      .post("/auth/refresh")
      .send({ refreshToken: aberta.refreshToken })
      .expect(401);

    const vivas = await getMigratorDb()
      .selectFrom("user_sessions")
      .select("id")
      .where("cmiam_sid", "=", sid)
      .where("revoked_at", "is", null)
      .execute();
    expect(vivas).toHaveLength(0); // a nova não nasceu e a antiga não ficou "rotacionada" à toa
  });

  it("refresh que perde a corrida (zero linhas revogadas) é recusado e não cria sessão", async () => {
    const alvo = await usuarioComSenha(org, "corrida-linhas@m21.test");
    const sid = `sid-corrida-${randomUUID()}`;
    const aberta = await auth.abrirSessaoCmiam(alvo.id, org.id, sid);
    const idLocal = sidDoToken(aberta.accessToken);
    const db = getMigratorDb();

    // Uma transação alheia (o logout central) trava a linha; o refresh lê, tenta revogar e espera.
    let pendente: Promise<request.Response> | undefined;
    await db.transaction().execute(async (trx) => {
      await sql`select 1 from user_sessions where id = ${idLocal} for update`.execute(trx);
      pendente = request(app.getHttpServer())
        .post("/auth/refresh")
        .send({ refreshToken: aberta.refreshToken })
        .then((r) => r);
      await new Promise((resolve) => setTimeout(resolve, 600));
      await trx
        .updateTable("user_sessions")
        .set({ revoked_at: new Date().toISOString(), revoked_reason: "logout-central" })
        .where("id", "=", idLocal)
        .execute();
    });
    expect((await pendente!).status).toBe(401);

    const vivas = await db
      .selectFrom("user_sessions")
      .select("id")
      .where("cmiam_sid", "=", sid)
      .where("revoked_at", "is", null)
      .execute();
    expect(vivas).toHaveLength(0); // antes da correção o refresh criava a sessão nova mesmo assim
  });

  it("revogarPorCmiamSid filtra pela organização: o mesmo sid em outra organização não cai", async () => {
    const daOrg = await usuarioComSenha(org, "sid-igual-a@m21.test");
    const daOutra = await usuarioComSenha(outraOrg, "sid-igual-b@m21.test");
    const sid = `sid-compartilhado-${randomUUID()}`;
    const a = await auth.abrirSessaoCmiam(daOrg.id, org.id, sid);
    const b = await auth.abrirSessaoCmiam(daOutra.id, outraOrg.id, sid);

    expect(await auth.revogarPorCmiamSid(org.id, sid)).toBe(1);
    await request(app.getHttpServer())
      .get("/session")
      .set("authorization", `Bearer ${a.accessToken}`)
      .expect(401);
    await request(app.getHttpServer())
      .get("/session")
      .set("authorization", `Bearer ${b.accessToken}`)
      .expect(200);
  });

  it("abrirSessaoCmiam recusa usuário inexistente, de outra organização ou desativado", async () => {
    const deOutra = await usuarioComSenha(outraOrg, "outra@m21.test");
    await expect(auth.abrirSessaoCmiam(deOutra.id, org.id, "sid-x")).rejects.toMatchObject({
      status: 401,
    });
    await expect(auth.abrirSessaoCmiam(randomUUID(), org.id, "sid-x")).rejects.toMatchObject({
      status: 401,
    });
    await getMigratorDb()
      .updateTable("users")
      .set({ status: "inativo" })
      .where("id", "=", deOutra.id)
      .execute();
    await expect(auth.abrirSessaoCmiam(deOutra.id, outraOrg.id, "sid-x")).rejects.toMatchObject({
      status: 401,
    });
    const linhas = await getMigratorDb()
      .selectFrom("user_sessions")
      .select("id")
      .where("cmiam_sid", "=", "sid-x")
      .execute();
    expect(linhas).toHaveLength(0);
  });

  it("conta mestre gerida: login local só dentro da janela de emergência aberta", async () => {
    const mestre = await usuarioComSenha(mestreOrg, "mestre@m21.test", "org_admin");
    await getMigratorDb()
      .updateTable("users")
      .set({ is_master_email: true })
      .where("id", "=", mestre.id)
      .execute();
    const comum = await usuarioComSenha(mestreOrg, "comum@m21.test");
    await vincular(mestreOrg, mestre);
    await vincular(mestreOrg, comum);

    await modo(mestreOrg, "managed"); // sem janela
    expect((await login(mestre.email, SENHA).expect(401)).body).toMatchObject(RECUSA);

    await modo(mestreOrg, "managed", -5); // janela vencida
    expect((await login(mestre.email, SENHA).expect(401)).body).toMatchObject(RECUSA);

    await modo(mestreOrg, "managed", 10); // janela aberta
    const entrou = (await login(mestre.email, SENHA).expect(200)).body;
    expect(entrou.user.email).toBe(mestre.email);
    // A janela é do MESTRE: conta gerida comum continua recusada, e o mestre não troca senha local.
    expect((await login(comum.email, SENHA).expect(401)).body).toMatchObject(RECUSA);
    await request(app.getHttpServer())
      .post("/auth/change-password")
      .set("authorization", `Bearer ${entrou.accessToken}`)
      .send({ senhaAtual: SENHA, senhaNova: "Outra-Senha-Valida-2026#x" })
      .expect(409);

    await modo(mestreOrg, "managed"); // janela fechada de novo
    expect((await login(mestre.email, SENHA).expect(401)).body).toMatchObject(RECUSA);
  });
});
