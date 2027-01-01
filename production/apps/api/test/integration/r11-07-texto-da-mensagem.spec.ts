import { randomUUID } from "node:crypto";
import { decifrarTexto } from "db";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import fastifyMultipart from "@fastify/multipart";
import type { ExecutionContext } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunityMessagingModule } from "../../src/modules/opportunity-messaging/opportunity-messaging.module.js";
import { OpportunityMessagingTemporalClientService } from "../../src/modules/opportunity-messaging/opportunity-messaging-temporal-client.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import {
  criarDemandaEntregue,
  desligarParComCmpcp,
  ligarParComCmpcp,
} from "../helpers/r10-cmpcp.js";

/** R11-07: o texto da mensagem vai no corpo do pedido, nunca no endereço. */
describe("R11-07: texto da mensagem fora do endereço", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  let opportunityId: string;
  let demandId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("r11-07");
    user = await createSyntheticUser(org, "bdm@r11-07.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa R11");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Opp R11");
    await ligarParComCmpcp();
    demandId = (await criarDemandaEntregue(org.id, opportunityId)).id;

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunityMessagingModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
          req.authClaims = { email: user.email, sub: user.id };
          return true;
        },
      })
      .overrideProvider(OpportunityMessagingTemporalClientService)
      .useValue({ startDelivery: async () => undefined, tentativaDoEnvio: async () => null })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.register(fastifyMultipart);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await desligarParComCmpcp();
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  const rota = () => `/opportunity-messaging/opportunities/${opportunityId}/messages`;
  const enviar = (sufixo = "") => request(app.getHttpServer()).post(`${rota()}${sufixo}`);
  async function gravadas(): Promise<(string | null)[]> {
    const linhas = await getMigratorDb()
      .selectFrom("opportunity_messages")
      .select(["id", "body", "cifra_chave"])
      .where("opportunity_id", "=", opportunityId)
      .execute();
    return linhas.map((l) =>
      decifrarTexto(org.id, "opportunity_messages.body", l.id, l.body, l.cifra_chave),
    );
  }

  const pedido = (body: string) => ({ body, demandId, messageId: randomUUID() });

  it("JSON grava o texto uma vez", async () => {
    await enviar().send(pedido("texto em JSON")).expect(201);
    expect((await gravadas()).filter((b) => b === "texto em JSON")).toHaveLength(1);
  });

  it("multipart (forma antiga, com arquivo) é recusado sem gravar nem repetir o texto", async () => {
    const res = await enviar().field("body", "MARCA multipart").expect(400);
    expect(JSON.stringify(res.body)).not.toContain("MARCA");
    expect((await gravadas()).join()).not.toContain("MARCA");
  });

  it.each(["?body=MARCA-antiga", "?%62ody=MARCA-antiga", "?texto=MARCA-antiga"])(
    "forma antiga %s é recusada sem gravar nem repetir o texto",
    async (sufixo) => {
      const res = await enviar(sufixo).send(pedido("junto")).expect(400);
      expect(JSON.stringify(res.body)).not.toContain("MARCA");
      expect((await gravadas()).join()).not.toMatch(/MARCA|junto/);
    },
  );

  it("corpo sem o campo de texto é recusado", async () => {
    const res = await enviar().send({ outro: "x" });
    expect(res.status).toBe(400);
  });

  it("texto acima do limite é recusado inteiro, sem gravar cortado", async () => {
    await enviar()
      .send(pedido("a".repeat(4001)))
      .expect(400);
    await enviar()
      .send(pedido("a".repeat(1_100_000)))
      .expect(413);
    expect((await gravadas()).some((b) => b?.startsWith("aaaa"))).toBe(false);
  });

  it.each([
    "infra/dedicated/docker-compose.install.yml",
    "infra/dedicated/web-nginx/40-cmcrm-nginx.sh",
  ])("%s não repete a linha do pedido de mensagem no registro de erros", (arquivo) => {
    const conf = readFileSync(resolve(__dirname, "../../../..", arquivo), "utf8");
    const bloco = /location ~\* \^\/api\/opportunity-messaging[^{]*\{([^}]*)\}/.exec(conf)?.[1];
    expect(bloco).toMatch(/error_log \/dev\/stderr crit;/);
  });
});
