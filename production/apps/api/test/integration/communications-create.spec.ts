import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommunicationsModule } from "../../src/modules/communications/communications.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * U-CRMA-26 (QA F2, 08/11/2026, CMCRM-030): `POST /communications` real (Supertest), com o
 * MESMO `ValidationPipe` global de `main.ts` ligado explicitamente — `billing.spec.ts` já
 * documenta por quê ("sem ele, o app de teste aceita entrada que o app real recusa"). Esta
 * lição veio de um achado real nesta mesma rodada (`approvals.spec.ts` não ligava o pipe e um
 * caso de validação obrigatória nunca foi exercitado de verdade — ver docs/05-DECISOES.md).
 *
 * Cobre as DUAS recusas exigidas pelo critério de aceite da unidade. O envio REAL (SMTP de
 * verdade, para `alvaro.sakae@gmail.com`, autorizado por D-EMAIL-TESTE-CMCRM) é feito à parte,
 * fora da suíte automatizada — não dá para depender de uma caixa de e-mail real existir só
 * para os testes passarem.
 */
function overrideAuthAs(user: SyntheticUser, org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };
}

describe("POST /communications: abrir thread nova (Supertest)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase02-comm-create");
    admin = await createSyntheticUser(org, "admin@communications-create.test", "org_admin");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CommunicationsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(admin, org))
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("U-CRMA-26: recusa (400) sem conexão de e-mail pessoal nem compartilhada configurada (CMCRM-030)", async () => {
    // Nenhuma linha em `integration_custom_email_connections` para esta organização —
    // `resolveSendableConnection` (pessoal, depois compartilhada) devolve null.
    const res = await request(app.getHttpServer())
      .post("/communications")
      .set("Authorization", "Bearer fake-token")
      .send({
        to: ["contato.novo@example.com"],
        subject: "QA CMCRM - U-CRMA-26",
        body: "mensagem de teste, sem conexão configurada",
      })
      .expect(400);
    expect(res.body.message).toMatch(/nenhuma conexão de e-mail configurada/);
  });

  it("U-CRMA-26: recusa (400) destinatário inválido, antes de qualquer tentativa de envio (CMCRM-030)", async () => {
    const res = await request(app.getHttpServer())
      .post("/communications")
      .set("Authorization", "Bearer fake-token")
      .send({
        to: ["isto-nao-e-um-email"],
        subject: "QA CMCRM - U-CRMA-26",
        body: "mensagem de teste, destinatário inválido",
      })
      .expect(400);
    expect(res.body.message).toBeDefined();
  });

  it("U-CRMA-26: recusa (400) corpo obrigatório ausente — DTO exige subject/body/to (CMCRM-030)", async () => {
    const res = await request(app.getHttpServer())
      .post("/communications")
      .set("Authorization", "Bearer fake-token")
      .send({ to: ["contato.novo@example.com"] })
      .expect(400);
    expect(res.body.message).toBeDefined();
  });
});
