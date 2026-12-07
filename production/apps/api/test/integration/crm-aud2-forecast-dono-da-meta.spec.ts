import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AnalyticsModule } from "../../src/modules/analytics/analytics.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { SalesTargetsModule } from "../../src/modules/sales-targets/sales-targets.module.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-AUD2, lacuna 3 — `GET /analytics/forecast` não devolvia o dono da meta pessoal, então a
 * tela não tinha como esconder "Remover" da meta alheia (o Gestor/Diretor, que LÊ todas as
 * metas, levava 403 ao clicar). Agora cada linha traz `ownerUserId`: o dono da meta pessoal;
 * `null` na meta de liderança.
 */
let org: SyntheticOrg;
let admin: SyntheticUser;
let outro: SyntheticUser;
let app: NestFastifyApplication;
let atual: SyntheticUser;

const guard = {
  canActivate: (context: ExecutionContext) => {
    const req = context.switchToHttp().getRequest();
    req.tenantContext = { organizationId: org.id, userId: atual.id, actorUserId: atual.id };
    req.authClaims = { email: atual.email, sub: atual.id };
    return true;
  },
};
const http = () => request(app.getHttpAdapter().getInstance().server);

describe("GET /analytics/forecast devolve o dono da meta (CRM-AUD2)", () => {
  beforeAll(async () => {
    org = await createSyntheticOrg("crm-aud2-forecast");
    admin = await createSyntheticUser(org, "admin@aud2-forecast.test", "org_admin");
    outro = await createSyntheticUser(org, "outro@aud2-forecast.test", "member");
    atual = admin;
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        SalesTargetsModule,
        AnalyticsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(guard)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("meta pessoal traz o dono; meta de liderança traz null", async () => {
    const periodo = { periodStart: "2027-03-01", periodEnd: "2027-03-31", targetValue: 500 };
    atual = outro;
    const pessoal = await http()
      .post("/sales-targets")
      .send({ ...periodo, metricKey: "receita_ganha", source: "pessoal" });
    expect(pessoal.status).toBe(201);
    atual = admin;
    const lider = await http()
      .post("/sales-targets")
      .send({ ...periodo, metricKey: "receita_ganha", source: "lider" });
    expect(lider.status).toBe(201);

    const forecast = await http().get("/analytics/forecast");
    expect(forecast.status).toBe(200);
    const linhas = forecast.body as Array<{
      id: string;
      source: string;
      ownerUserId: string | null;
    }>;
    expect(linhas.find((l) => l.id === pessoal.body.id)?.ownerUserId).toBe(outro.id);
    expect(linhas.find((l) => l.id === lider.body.id)?.ownerUserId).toBeNull();
  });
});
