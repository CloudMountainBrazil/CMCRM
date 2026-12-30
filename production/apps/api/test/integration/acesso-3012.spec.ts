import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe } from "@nestjs/common";
import { decryptSecret, encryptSecret } from "integrations-security";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { AuthService } from "../../src/modules/auth/auth.service.js";
import { RecuperacaoService } from "../../src/modules/auth/recuperacao.service.js";
import { CommunicationsModule } from "../../src/modules/communications/communications.module.js";
import { IdentityModule } from "../../src/modules/identity/identity.module.js";
import { IntegrationsModule } from "../../src/modules/integrations/integrations.module.js";
import { PresalesInboundEmailService } from "../../src/modules/presales-inbound/presales-inbound-email.service.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { SmtpDeCaptura } from "../helpers/smtp-de-captura.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  limparContadoresDeLimite,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

// O SMTP de captura fica em 127.0.0.1, que a guarda de rede recusa de propósito.
vi.mock("integrations-security", async (original) => ({
  ...(await original<typeof import("integrations-security")>()),
  resolvePublicHost: vi.fn(async (host: string) => host),
}));

const SENHA = "Senha-De-Partida#2026";
const NOVA = "Senha-Criada-Pelo-Link#2027";

/** Credencial inventada, só do servidor de captura. */
const SENHA_DO_SMTP = ["segredo", "do", "smtp"].join("-");

describe("R1-05, R1-06 e R1-02: envio da organização, links de acesso e fim da caixa pessoal", () => {
  const smtp = new SmtpDeCaptura();
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let membro: SyntheticUser;
  let app: NestFastifyApplication;
  let auth: AuthService;
  let recuperacao: RecuperacaoService;
  let tokenAdmin: string;
  let tokenMembro: string;
  let n = 0;

  const http = () => request(app.getHttpServer());
  const como = (token: string) => ({ Authorization: `Bearer ${token}` });
  const entrar = (email: string, senha: string) =>
    http().post("/auth/login").send({ email, senha });
  const servidor = () => ({
    smtpHost: "127.0.0.1",
    smtpPort: smtp.porta,
    smtpUseTls: false,
    username: "avisos@acesso.test",
  });
  const linhaDaOrg = () =>
    getMigratorDb()
      .selectFrom("integration_custom_email_connections")
      .selectAll()
      .where("organization_id", "=", org.id)
      .where("user_id", "is", null)
      .executeTakeFirstOrThrow();

  async function conta(status = "ativo") {
    const user = await createSyntheticUser(org, `c${++n}@acesso.test`, "member");
    await auth.definirSenha(
      { organizationId: org.id },
      { id: user.id, organization_id: org.id },
      SENHA,
    );
    await getMigratorDb().updateTable("users").set({ status }).where("id", "=", user.id).execute();
    return user;
  }
  async function pedir(email: string) {
    const resposta = await http().post("/auth/recuperar-senha").send({ email });
    await recuperacao.aguardarPendentes();
    return resposta;
  }
  function linkPara(email: string): string {
    const mensagem = smtp.mensagens.filter((m) => m.para.includes(email)).at(-1);
    const achado = /redefinir-senha#(?:recuperacao|convite)=([\w.-]+)/.exec(mensagem?.corpo ?? "");
    expect(achado, `link enviado a ${email}`).not.toBeNull();
    return achado![1]!;
  }
  const redefinir = (token: string, senhaNova = NOVA) =>
    http().post("/auth/redefinir-senha").send({ token, senhaNova });

  beforeAll(async () => {
    await smtp.ligar();
    org = await createSyntheticOrg("acesso-3012");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        AuthModule,
        IdentityModule,
        IntegrationsModule,
        UsersTeamsModule,
        CommunicationsModule,
      ],
      providers: [PresalesInboundEmailService],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    auth = app.get(AuthService);
    recuperacao = app.get(RecuperacaoService);
    await limparContadoresDeLimite();
    admin = await createSyntheticUser(org, "admin@acesso.test", "org_admin");
    membro = await createSyntheticUser(org, "membro@acesso.test", "member");
    for (const u of [admin, membro]) {
      await auth.definirSenha(
        { organizationId: org.id },
        { id: u.id, organization_id: org.id },
        SENHA,
      );
    }
    tokenAdmin = (await entrar(admin.email, SENHA).expect(200)).body.accessToken;
    tokenMembro = (await entrar(membro.email, SENHA).expect(200)).body.accessToken;
  });
  beforeEach(async () => {
    await limparContadoresDeLimite();
    smtp.atrasoDoDataMs = 0;
  });
  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
    await smtp.desligar();
  });

  describe("R1-05: servidor de envio", () => {
    const rota = "/integrations/custom-email/organization";

    it("usuário comum não lê, não grava e não testa", async () => {
      const lido = await http().get(rota).set(como(tokenMembro));
      expect(lido.status).toBe(403);
      await http().patch(rota).set(como(tokenMembro)).send(servidor()).expect(403);
      await http().post(`${rota}/test`).set(como(tokenMembro)).expect(403);
    });

    it("de instalação vazia: só SMTP, senha cifrada e invisível, teste chega", async () => {
      await http().patch(rota).set(como(tokenAdmin)).send(servidor()).expect(400);
      const salvo = await http()
        .patch(rota)
        .set(como(tokenAdmin))
        .send({ ...servidor(), password: SENHA_DO_SMTP })
        .expect(200);
      expect(JSON.stringify(salvo.body)).not.toContain(SENHA_DO_SMTP);
      expect(salvo.body).not.toHaveProperty("password");
      const linha = await linhaDaOrg();
      expect(linha.imap_host).toBeNull();
      expect(linha.password_encrypted).not.toContain(SENHA_DO_SMTP);

      await http().post(`${rota}/test`).set(como(tokenAdmin)).expect(200);
      expect(smtp.mensagens.at(-1)?.para).toEqual([admin.email]);
    });

    it("troca sem redigitar a senha só com o mesmo destino, e preserva o que já existia", async () => {
      await getMigratorDb()
        .updateTable("integration_custom_email_connections")
        .set({ imap_host: "imap.antigo.test", password_encrypted: encryptSecret("a-de-antes") })
        .where("organization_id", "=", org.id)
        .execute();
      await http().patch(rota).set(como(tokenAdmin)).send(servidor()).expect(200);
      const linha = await linhaDaOrg();
      expect(linha.imap_host).toBe("imap.antigo.test");
      expect(decryptSecret(linha.password_encrypted)).toBe("a-de-antes");

      await http()
        .patch(rota)
        .set(como(tokenAdmin))
        .send({ ...servidor(), smtpHost: "outro.destino.test" })
        .expect(400);
    });

    it("o aviso de marco chega", async () => {
      await app.get(PresalesInboundEmailService).avisarMarcoForte({
        organizationId: org.id,
        demandId: "d1",
        opportunityId: "o1",
        opportunityName: "Obra de teste",
        sentByUserId: membro.id,
        evento: "proposta.liberada",
        motivo: null,
        quem: null,
      });
      expect(smtp.mensagens.at(-1)?.para).toEqual([membro.email]);
    });
  });

  describe("R1-06: recuperação e convite", () => {
    it("diz que há envio por e-mail", async () => {
      expect((await http().get("/auth/recuperacao").expect(200)).body).toEqual({ porEmail: true });
    });

    it("mesma resposta para conta existente ou não, antes de o e-mail sair", async () => {
      const user = await conta();
      const pendente = await conta("convite-pendente");
      const inativa = await conta("inativo");
      smtp.mensagens.length = 0;
      smtp.atrasoDoDataMs = 1500;
      const medir = async (email: string) => {
        const inicio = Date.now();
        const r = await http().post("/auth/recuperar-senha").send({ email });
        return { status: r.status, corpo: r.text, ms: Date.now() - inicio };
      };
      const respostas = [
        await medir(user.email),
        await medir("ninguem@acesso.test"),
        await medir(pendente.email),
        await medir(inativa.email),
      ];
      for (const r of respostas) {
        expect([r.status, r.corpo]).toEqual([202, ""]);
        expect(r.ms).toBeLessThan(1000);
      }
      await recuperacao.aguardarPendentes();
      expect(smtp.mensagens.flatMap((m) => m.para)).toEqual([user.email]);
    });

    it("limita os pedidos, exista ou não a conta", async () => {
      for (const email of [(await conta()).email, "fantasma@acesso.test"]) {
        for (let i = 0; i < 3; i += 1) expect((await pedir(email)).status).toBe(202);
        expect((await pedir(email)).status).toBe(429);
      }
    });

    it("troca a senha uma vez; a antiga e as sessões antigas caem; nada sensível na trilha", async () => {
      const user = await conta();
      const sessao = (await entrar(user.email, SENHA).expect(200)).body;
      await pedir(user.email);
      const token = linkPara(user.email);

      await redefinir(token, "curta").expect(400);
      await redefinir(token).expect(204);
      await redefinir(token, "Outra-Senha-Qualquer#2028").expect(400);

      await entrar(user.email, SENHA).expect(401);
      await entrar(user.email, NOVA).expect(200);
      await http().post("/auth/refresh").send({ refreshToken: sessao.refreshToken }).expect(401);
      await http().get("/auth/password-policy").set(como(sessao.accessToken)).expect(401);

      const trilha = await getMigratorDb()
        .selectFrom("audit_log")
        .selectAll()
        .where("organization_id", "=", org.id)
        .execute();
      expect(JSON.stringify(trilha)).not.toContain(token.split(".")[1]);
      expect(JSON.stringify(trilha)).not.toContain(NOVA);
    });

    it("dois cliques ao mesmo tempo: um só passa", async () => {
      const user = await conta();
      await pedir(user.email);
      const token = linkPara(user.email);
      const r = await Promise.all([redefinir(token), redefinir(token)]);
      expect(r.map((x) => x.status).sort()).toEqual([204, 400]);
    });

    it("link substituído, vencido ou atropelado pelo administrador não vale", async () => {
      const user = await conta();
      await pedir(user.email);
      const primeiro = linkPara(user.email);
      await pedir(user.email);
      const segundo = linkPara(user.email);
      await redefinir(primeiro).expect(400);

      await getMigratorDb()
        .updateTable("account_access_links")
        .set({ expires_at: new Date(Date.now() - 1000).toISOString() })
        .where("user_id", "=", user.id)
        .execute();
      await redefinir(segundo).expect(400);

      await limparContadoresDeLimite();
      await pedir(user.email);
      const terceiro = linkPara(user.email);
      await auth.definirSenha(
        { organizationId: org.id },
        { id: user.id, organization_id: org.id },
        "Posta-Pelo-Administrador#2027",
      );
      await redefinir(terceiro).expect(400);
    });

    it("convite é outro link: só o administrador envia, e não redefine conta ativa", async () => {
      const pendente = await conta("convite-pendente");
      const rota = `/users/${pendente.id}/enviar-convite`;
      await http().post(rota).set(como(tokenMembro)).expect(403);
      await http().post(rota).set(como(tokenAdmin)).expect(200);
      const convite = linkPara(pendente.email);
      expect(smtp.mensagens.at(-1)?.corpo).toContain("#convite=");

      await getMigratorDb()
        .updateTable("users")
        .set({ status: "ativo" })
        .where("id", "=", pendente.id)
        .execute();
      await redefinir(convite).expect(400);
      await http().post(rota).set(como(tokenAdmin)).expect(400);

      await getMigratorDb()
        .updateTable("users")
        .set({ status: "convite-pendente" })
        .where("id", "=", pendente.id)
        .execute();
      await redefinir(convite).expect(204);
      await entrar(pendente.email, NOVA).expect(200);
    });

    it("com o CMIaM, não há recuperação local paralela", async () => {
      const user = await conta();
      await pedir(user.email);
      const antes = linkPara(user.email);
      await getMigratorDb()
        .insertInto("iam_integration")
        .values({
          organization_id: org.id,
          integration_mode: "managed",
          issuer: "https://cmiam.test",
        })
        .execute();
      try {
        smtp.mensagens.length = 0;
        expect((await pedir(user.email)).status).toBe(202);
        expect(smtp.mensagens).toEqual([]);
        await redefinir(antes).expect(400);
      } finally {
        await getMigratorDb()
          .deleteFrom("iam_integration")
          .where("organization_id", "=", org.id)
          .execute();
      }
    });
  });

  describe("R1-02: sem caixa pessoal e sem compositor", () => {
    it("as rotas pessoais e a de abrir conversa por e-mail não existem", async () => {
      await http().get("/integrations/custom-email/me").set(como(tokenAdmin)).expect(404);
      await http()
        .patch("/integrations/custom-email/me")
        .set(como(tokenAdmin))
        .send({})
        .expect(404);
      const aberta = await http().post("/communications").set(como(tokenAdmin)).send({});
      expect(aberta.status).toBe(404);
    });

    it("responder é recusado, mesmo com servidor da organização; a nota interna fica", async () => {
      const id = (
        await getMigratorDb()
          .insertInto("communications")
          .values({
            organization_id: org.id,
            channel: "email",
            contact_email: "cliente@acesso.test",
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
      smtp.mensagens.length = 0;
      const recusa = await http()
        .post(`/communications/${id}/messages`)
        .set(como(tokenAdmin))
        .send({ kind: "text", body: "resposta" })
        .expect(400);
      expect(recusa.body.message).toContain("não envia mais e-mail");
      await http()
        .post(`/communications/${id}/messages`)
        .set(como(tokenAdmin))
        .send({ kind: "note", body: "ligar amanhã" })
        .expect(201);
      expect(smtp.mensagens).toEqual([]);
    });
  });

  describe("F03: e-mail sem diferença de maiúsculas e convite que ativa", () => {
    const situacao = async (id: string) =>
      (
        await getMigratorDb()
          .selectFrom("users")
          .select("status")
          .where("id", "=", id)
          .executeTakeFirstOrThrow()
      ).status;

    beforeAll(async () => {
      await limparContadoresDeLimite();
    });

    it("cadastro antigo com maiúsculas entra digitando em minúsculas", async () => {
      const user = await createSyntheticUser(org, "Cadastro.Antigo@Acesso.test", "member");
      await auth.definirSenha(
        { organizationId: org.id },
        { id: user.id, organization_id: org.id },
        SENHA,
      );
      const entrada = await entrar("cadastro.antigo@acesso.test", SENHA).expect(200);
      const sessao = await http().get("/session").set(como(entrada.body.accessToken)).expect(200);
      expect(sessao.body.user?.id).toBe(user.id);
    });

    it("a primeira troca da senha provisória já ativa o convite", async () => {
      const user = await conta("convite-pendente");
      await getMigratorDb()
        .updateTable("users")
        .set({ must_change_password: true })
        .where("id", "=", user.id)
        .execute();
      await auth.trocarPropriaSenha(
        { organizationId: org.id, actorUserId: user.id },
        user.id,
        SENHA,
        NOVA,
      );
      expect(await situacao(user.id)).toBe("ativo");
    });

    it("senha criada pelo link de convite já ativa a conta", async () => {
      const pendente = await conta("convite-pendente");
      await http().post(`/users/${pendente.id}/enviar-convite`).set(como(tokenAdmin)).expect(200);
      await redefinir(linkPara(pendente.email)).expect(204);
      expect(await situacao(pendente.id)).toBe("ativo");
    });

    it("o convite grava o e-mail em minúsculas", async () => {
      const resposta = await http().post("/users/invite").set(como(tokenAdmin)).send({
        name: "Pessoa Nova",
        email: "Pessoa.Nova@Acesso.test",
        permissionProfileSlug: "executivo-comercial",
      });
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(201);
      const gravado = await getMigratorDb()
        .selectFrom("users")
        .select("email")
        .where("organization_id", "=", org.id)
        .where("name", "=", "Pessoa Nova")
        .executeTakeFirstOrThrow();
      expect(gravado.email).toBe("pessoa.nova@acesso.test");
    });
  });
});
