import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { HttpException, ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommunicationsModule } from "../../src/modules/communications/communications.module.js";
import { CommunicationsService } from "../../src/modules/communications/communications.service.js";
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

  /**
   * Ressalva S2 da revisão de segurança (F2): `create` ganhou limite real de envio
   * (`RateLimitBucketStore`, 30/usuário e 200/organização por hora). Cada teste abre o SEU
   * PRÓPRIO módulo Nest (instância nova de `CommunicationsService`, balde zerado) — não
   * compartilha o `app`/`admin` do `describe` acima, então a ordem dos testes não importa.
   */
  it("S2: recusa 429 em pt-BR após 30 envios de e-mail pelo MESMO usuário na mesma hora (U-CRMA-26, rate limit por usuário)", async () => {
    const rlOrg = await createSyntheticOrg("fase02-comm-create-ratelimit-user");
    const rlAdmin = await createSyntheticUser(rlOrg, "admin@comm-ratelimit-user.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CommunicationsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(rlAdmin, rlOrg))
      .compile();
    const rlApp = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    rlApp.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await rlApp.init();
    await rlApp.getHttpAdapter().getInstance().ready();
    try {
      const send = () =>
        request(rlApp.getHttpServer())
          .post("/communications")
          .set("Authorization", "Bearer fake-token")
          .send({
            to: ["contato.novo@example.com"],
            subject: "QA CMCRM - S2 rate limit usuário",
            body: "mensagem de teste, rate limit por usuário",
          });

      // As 30 primeiras passam pelo limite (e recusam 400 por falta de conexão de e-mail —
      // mesma causa já provada acima; o que importa aqui é NUNCA 429 antes da trigésima).
      for (let i = 0; i < 30; i++) {
        const res = await send();
        expect(res.status).toBe(400);
        expect(res.body.message).not.toMatch(/tente novamente/);
      }

      const blocked = await send();
      expect(blocked.status).toBe(429);
      expect(blocked.body.message).toMatch(/muitos e-mails enviados por este usuário/i);
    } finally {
      await rlApp.close();
      await deleteSyntheticOrg(rlOrg.id);
    }
  }, 30_000);

  it("S2: recusa 429 em pt-BR após 200 envios de e-mail pela MESMA organização na mesma hora, mesmo com vários usuários (U-CRMA-26, rate limit por organização)", async () => {
    const rlOrg = await createSyntheticOrg("fase02-comm-create-ratelimit-org");
    const users: SyntheticUser[] = [];
    for (let i = 0; i < 7; i++) {
      users.push(await createSyntheticUser(rlOrg, `user${i}@comm-ratelimit-org.test`, "org_admin"));
    }
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CommunicationsModule,
      ],
    }).compile();
    const service = moduleRef.get(CommunicationsService);

    async function attemptSend(user: SyntheticUser): Promise<number> {
      try {
        await service.create(
          { organizationId: rlOrg.id, userId: user.id, actorUserId: user.id },
          user.email,
          {
            to: ["contato.novo@example.com"],
            subject: "QA CMCRM - S2 rate limit organização",
            body: "mensagem de teste, rate limit por organização",
          } as Parameters<CommunicationsService["create"]>[2],
        );
        return 201;
      } catch (err) {
        if (err instanceof HttpException) return err.getStatus();
        throw err;
      }
    }

    try {
      // Round-robin por 7 usuários até 200 chamadas no total: nenhum usuário sozinho passa de
      // 29 (abaixo do teto de 30/usuário) — o 429 só pode vir do balde DA ORGANIZAÇÃO.
      const statuses: number[] = [];
      let userIndex = 0;
      while (statuses.length < 200) {
        statuses.push(await attemptSend(users[userIndex % users.length]));
        userIndex += 1;
      }
      expect(statuses.every((s) => s === 400)).toBe(true);

      const blockedStatus = await attemptSend(users[userIndex % users.length]);
      expect(blockedStatus).toBe(429);
    } finally {
      await moduleRef.close();
      await deleteSyntheticOrg(rlOrg.id);
    }
  }, 30_000);
});
