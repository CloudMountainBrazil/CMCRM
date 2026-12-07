import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { CustomFieldsModule } from "../../src/modules/custom-fields/custom-fields.module.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * A-C-05 (CRM-G1) — `PUT /custom-field-values/:entityType/:entityId/:fieldDefinitionId` devolvia
 * 400 "property value should not exist" sempre: o DTO não tinha decorator em `value` e o
 * ValidationPipe (`whitelist + forbidNonWhitelisted`) o tratava como propriedade inexistente.
 * HTTP real, com o pipe igual ao de `main.ts`.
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

describe("PUT /custom-field-values (A-C-05)", () => {
  beforeAll(async () => {
    org = await createSyntheticOrg("crm-g1-cfv");
    admin = await createSyntheticUser(org, "admin@crm-g1-cfv.test", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CustomFieldsModule,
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

  it("grava 7 em campo number (200), lê de volta, limpa com null e recusa 'abc' (400 do serviço)", async () => {
    const companyId = await createSyntheticCompany(org, "Empresa campo PUT (CRM-G1)");
    const def = await http()
      .post("/custom-field-definitions")
      .send({
        entityType: "company",
        key: "faturamento_g1",
        label: "Faturamento",
        fieldType: "number",
      });
    expect(def.status).toBe(201);
    const url = `/custom-field-values/company/${companyId}/${def.body.id}`;
    const valorLido = async () =>
      (
        (await http().get(`/custom-field-values/company/${companyId}`)).body as Array<{
          fieldDefinitionId: string;
          value: unknown;
        }>
      ).find((v) => v.fieldDefinitionId === def.body.id)?.value;

    const put = await http().put(url).send({ value: 7 });
    expect(put.status).toBe(200);
    expect(await valorLido()).toBe(7);

    const ruim = await http().put(url).send({ value: "abc" });
    expect(ruim.status).toBe(400);
    expect(JSON.stringify(ruim.body)).not.toMatch(/should not exist/);
    expect(await valorLido()).toBe(7);

    const limpa = await http().put(url).send({ value: null });
    expect(limpa.status).toBe(200);
    expect(await valorLido()).toBeNull();
  });
});
