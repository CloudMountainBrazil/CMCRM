import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * A-C-01 (CRM-G2): `PATCH /companies/:id` gravava o CNPJ de OUTRA empresa da organização sem
 * aviso (só `create` checava, U-CRMA-21), e o 409 do `create` perdia o `existingCompanyId`
 * porque o filtro global reescreve o corpo para `{statusCode, message}`.
 *
 * HTTP real com o `AllExceptionsFilter` REAL registrado (o corpo de erro é o que se prova).
 */
const CNPJ_A = "11.222.333/0001-81";
const CNPJ_B = "11.444.777/0001-61";

describe("CNPJ duplicado em PATCH/POST /companies (A-C-01)", () => {
  let org: SyntheticOrg;
  let outraOrg: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  const http = () => request(app.getHttpAdapter().getInstance().server);
  const guard = {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("g2-taxid");
    outraOrg = await createSyntheticOrg("g2-taxid-outra");
    user = await createSyntheticUser(org, "admin@g2.cmcrm", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(guard)
      .overrideProvider(CnpjEnrichmentService)
      .useValue({ tryEnrich: async () => null })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(
      new AllExceptionsFilter({ setContext: vi.fn(), error: vi.fn(), warn: vi.fn() } as never),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(outraOrg.id);
    await closeTestDbConnections();
  });

  const taxIdDe = async (id: string) =>
    (
      await getMigratorDb()
        .selectFrom("companies")
        .select(["tax_id as taxId"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow()
    ).taxId;

  it("PATCH com o CNPJ de outra empresa (mesmo formatado diferente): 409 com existingCompanyId e nada gravado", async () => {
    const dona = await createSyntheticCompany(org, "Dona do CNPJ", { taxId: CNPJ_A });
    const outra = await createSyntheticCompany(org, "Quer o mesmo CNPJ", { taxId: CNPJ_B });
    const res = await http().patch(`/companies/${outra}`).send({ taxId: "11222333000181" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      statusCode: 409,
      message: expect.stringContaining("Dona do CNPJ"),
      existingCompanyId: dona,
    });
    expect(await taxIdDe(outra)).toBe(CNPJ_B);
  });

  it("PATCH com o próprio CNPJ: 200 (a própria empresa não conta como duplicata)", async () => {
    const id = await createSyntheticCompany(org, "Própria", { taxId: "11.555.666/0001-22" });
    const res = await http().patch(`/companies/${id}`).send({ taxId: "11.555.666/0001-22" });
    expect(res.status).toBe(200);
  });

  it("PATCH com CNPJ que só existe em OUTRA organização: 200 (a checagem é por organização)", async () => {
    await createSyntheticCompany(outraOrg, "Em outra org", { taxId: "22.333.444/0001-81" });
    const id = await createSyntheticCompany(org, "Livre", {});
    const res = await http().patch(`/companies/${id}`).send({ taxId: "22.333.444/0001-81" });
    expect(res.status).toBe(200);
  });

  it("POST com CNPJ existente: o 409 agora traz existingCompanyId no corpo", async () => {
    const dona = await createSyntheticCompany(org, "Dona POST", { taxId: "33.444.555/0001-81" });
    const res = await http().post("/companies").send({ name: "Nova", taxId: "33.444.555/0001-81" });
    expect(res.status).toBe(409);
    expect(res.body.existingCompanyId).toBe(dona);
  });

  it("outro erro qualquer mantém o corpo de antes: 404 só {statusCode, message}", async () => {
    const res = await http()
      .patch("/companies/00000000-0000-4000-8000-000000000000")
      .send({ name: "x" });
    expect(res.status).toBe(404);
    expect(Object.keys(res.body).sort()).toEqual(["message", "statusCode"]);
  });
});
