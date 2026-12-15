import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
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
 * F6 — `POST /auth/login` recusa IGUAL nos três casos, e nenhum deles vira 500.
 *
 * ## O defeito que originou este arquivo (medido em 01/09/2026 contra a API de dev)
 *
 * Um corpo sem o campo `senha` (ou com o nome errado, `password`) chegava ao serviço com
 * `senha === undefined`, e o `scrypt` do Node lançava `ERR_INVALID_ARG_TYPE` — **500**. O mesmo
 * corpo com um e-mail de conta SEM `password_hash` devolvia 401, porque `comparePasswords`
 * retornava cedo antes de tocar no scrypt. Duas contas, dois status: a diferença enumera quais
 * e-mails existem e quais ainda não têm credencial, que é exatamente o que a mensagem única
 * ("e-mail ou senha inválidos") existe para impedir.
 *
 * ## Por que a app deste teste NÃO monta o `ValidationPipe` global
 *
 * Não é descuido: é a reprodução da condição real. O `ValidationPipe` só valida um DTO quando
 * `design:paramtypes` existe, e o runtime de desenvolvimento (`tsx`/esbuild) não emite esse
 * metadado — o mesmo achado da Fase 0 que obriga `@Inject()` explícito em todo construtor do Nest
 * neste repo. Em dev, portanto, o corpo chega cru ao controller. Um teste que ligasse o pipe
 * provaria o pipe, não o serviço; e é o serviço que precisa recusar sozinho, porque ele é o que
 * responde nos dois runtimes.
 *
 * ## Custo constante
 *
 * A convergência não é só de status e mensagem. `comparePasswords` paga o MESMO scrypt quando não
 * há hash para comparar (alvo falso, dentro do próprio `password-hash.ts`), então os três casos
 * também levam o mesmo tempo — sem isso, o relógio responderia o que a mensagem se recusa a
 * responder. O tempo não é asserção aqui (medir latência num teste é receita de flake); o que se
 * garante por teste é que o caminho sem hash PASSA pela comparação, o que este arquivo cobre ao
 * exigir a mesma resposta dos três.
 */
const RECUSA = { statusCode: 401, message: "e-mail ou senha inválidos" };
const SENHA_REAL = "Senha-De-Teste-F6-2026!";

describe("F6: login — os três casos de credencial recusada são indistinguíveis de fora", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let comSenha: SyntheticUser;
  let semSenha: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("f6-login-convergencia");
    comSenha = await createSyntheticUser(org, "com-senha@f6-login.test", "member");
    semSenha = await createSyntheticUser(org, "sem-senha@f6-login.test", "member");
    await getMigratorDb()
      .updateTable("users")
      .set({ password_hash: await hashPassword(SENHA_REAL) })
      .where("id", "=", comSenha.id)
      .execute();

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuthModule],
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

  it("caso 1 — e-mail que não existe: 401 com a recusa genérica", async () => {
    const res = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "ninguem-com-esse-email@f6-login.test", senha: "seja-la-o-que-for" })
      .expect(401);
    expect(res.body).toMatchObject(RECUSA);
  });

  it("caso 2 — e-mail que existe mas com password_hash nulo: a MESMA 401", async () => {
    const res = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: semSenha.email, senha: "seja-la-o-que-for" })
      .expect(401);
    expect(res.body).toMatchObject(RECUSA);
  });

  it("caso 3 — e-mail que existe, com senha errada: a MESMA 401", async () => {
    const res = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: comSenha.email, senha: "essa-nao-e-a-senha" })
      .expect(401);
    expect(res.body).toMatchObject(RECUSA);
  });

  it("regressão do 500: corpo com o campo de senha ausente ou com o nome errado também recusa 401", async () => {
    const semCampo = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: comSenha.email })
      .expect(401);
    expect(semCampo.body).toMatchObject(RECUSA);

    const nomeErrado = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: "ninguem-com-esse-email@f6-login.test", password: "x" })
      .expect(401);
    expect(nomeErrado.body).toMatchObject(RECUSA);

    // Corpo vazio: nem e-mail. Antes disto, `email.trim()` de `undefined` era outro 500.
    const vazio = await request(app.getHttpServer()).post("/auth/login").send({}).expect(401);
    expect(vazio.body).toMatchObject(RECUSA);
  });

  it("a senha certa continua entrando (a convergência recusa o que é para recusar, e só)", async () => {
    const res = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: comSenha.email, senha: SENHA_REAL })
      .expect(200);
    expect(typeof res.body.accessToken).toBe("string");
    expect(typeof res.body.refreshToken).toBe("string");
  });

  it("as rotas irmãs de sessão também não estouram com corpo incompleto (refresh 401, logout 204)", async () => {
    const refresh = await request(app.getHttpServer()).post("/auth/refresh").send({}).expect(401);
    expect(refresh.body.message).toBe("sessão inválida");
    await request(app.getHttpServer()).post("/auth/logout").send({}).expect(204);
  });
});
