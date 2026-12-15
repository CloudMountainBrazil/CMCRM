import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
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
 * A-C-06 (CRM-G1) — meta repetida no mesmo escopo/período violava
 * `sales_targets_unique_scope_idx` (23505) e saía 500; agora é 409 com mensagem, no POST e no
 * PATCH que move o período para cima de outra meta.
 */
let org: SyntheticOrg;
let admin: SyntheticUser;
let app: NestFastifyApplication;

const guard = {
  canActivate: (context: ExecutionContext) => {
    const req = context.switchToHttp().getRequest();
    req.tenantContext = { organizationId: org.id, userId: admin.id, actorUserId: admin.id };
    req.authClaims = { email: admin.email, sub: admin.id };
    return true;
  },
};
const http = () => request(app.getHttpAdapter().getInstance().server);

describe("POST/PATCH /sales-targets duplicado (A-C-06)", () => {
  beforeAll(async () => {
    org = await createSyntheticOrg("crm-g1-meta");
    admin = await createSyntheticUser(org, "admin@crm-g1-meta.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        SalesTargetsModule,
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

  it("POST repetido => 409 com mensagem; PATCH que colide => 409; metas distintas seguem 201", async () => {
    const corpo = (periodStart: string, periodEnd: string) => ({
      metricKey: "receita_ganha",
      periodStart,
      periodEnd,
      targetValue: 1000,
    });
    const a = await http().post("/sales-targets").send(corpo("2027-01-01", "2027-01-31"));
    expect(a.status).toBe(201);
    const dup = await http().post("/sales-targets").send(corpo("2027-01-01", "2027-01-31"));
    expect(dup.status).toBe(409);
    expect(JSON.stringify(dup.body)).toMatch(/já existe uma meta/);

    const b = await http().post("/sales-targets").send(corpo("2027-02-01", "2027-02-28"));
    expect(b.status).toBe(201);
    const colide = await http()
      .patch(`/sales-targets/${b.body.id}`)
      .send({ periodStart: "2027-01-01", periodEnd: "2027-01-31" });
    expect(colide.status).toBe(409);
    expect(JSON.stringify(colide.body)).toMatch(/já existe uma meta/);
  });
});
