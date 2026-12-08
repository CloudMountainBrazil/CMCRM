import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { ReportDefinitionsModule } from "../../src/modules/report-definitions/report-definitions.module.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-AUD2, lacuna 1: gravar e remover relatório manual exige `business.write` (o Visualizador
 * é só leitura). `reports.view` continua o piso de leitura e de `preview`. Só `JwtAuthGuard` é
 * mockado; `ReportsViewGuard` e `BusinessWriteGuard` são os reais.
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

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      ReportDefinitionsModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

const corpo = {
  name: "Pipeline por estágio (AUD2)",
  metric: "pipeline_value",
  dimension: "estagio",
  chartType: "funil",
};

describe("report-definitions: escrita só com business.write (CRM-AUD2)", () => {
  let org: SyntheticOrg;
  let executivo: SyntheticUser;
  let visualizador: SyntheticUser;
  let executivoApp: NestFastifyApplication;
  let visualizadorApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-aud2-report-def");
    executivo = await createSyntheticUser(org, "executivo@aud2.test", "member");
    visualizador = await createSyntheticUser(org, "visualizador@aud2.test", "member");
    await assignProfileBySlug(org, visualizador.id, "visualizador");
    executivoApp = await bootAppAs(executivo, org);
    visualizadorApp = await bootAppAs(visualizador, org);
  }, 60000);

  afterAll(async () => {
    await executivoApp?.close();
    await visualizadorApp?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("Visualizador: POST /report-definitions = 403; Executivo = 201", async () => {
    const negado = await request(visualizadorApp.getHttpServer())
      .post("/report-definitions")
      .set("Authorization", "Bearer fake-token")
      .send(corpo);
    expect(negado.status).toBe(403);

    const criado = await request(executivoApp.getHttpServer())
      .post("/report-definitions")
      .set("Authorization", "Bearer fake-token")
      .send(corpo);
    expect(criado.status).toBe(201);
  });

  it("Visualizador: DELETE /report-definitions/:id = 403 (e o relatório continua lá)", async () => {
    const criado = await request(executivoApp.getHttpServer())
      .post("/report-definitions")
      .set("Authorization", "Bearer fake-token")
      .send({ ...corpo, name: "Para remover (AUD2)" });
    expect(criado.status).toBe(201);
    const id = (criado.body as { id: string }).id;

    const negado = await request(visualizadorApp.getHttpServer())
      .delete(`/report-definitions/${id}`)
      .set("Authorization", "Bearer fake-token");
    expect(negado.status).toBe(403);

    const lista = await request(visualizadorApp.getHttpServer())
      .get("/report-definitions")
      .set("Authorization", "Bearer fake-token");
    expect(lista.status).toBe(200);
    expect(JSON.stringify(lista.body)).toContain(id);
  });

  it("Visualizador continua lendo: GET /report-definitions = 200", async () => {
    const lista = await request(visualizadorApp.getHttpServer())
      .get("/report-definitions")
      .set("Authorization", "Bearer fake-token");
    expect(lista.status).toBe(200);
  });
});
