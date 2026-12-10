import { randomBytes } from "node:crypto";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import { AutomationRulesService } from "../../src/modules/automations/automation-rules.service.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import type { CnpjEnrichmentResult } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.types.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { EnrichmentModule } from "../../src/modules/enrichment/enrichment.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

/**
 * CRM-L11c — (1) a automação `registro_criado` da empresa enxerga, na criação, os mesmos dados
 * de antes do L11b (a razão social vinda do cartão da Receita vira o nome; as colunas de
 * enriquecimento nascem no insert), com UMA consulta à fonte por criação; (2) a importação em
 * lote NÃO consulta a fonte por linha. Fonte (BrasilAPI via data-proxy) simulada e contada.
 */
afterAll(async () => {
  await closeTestDbConnections();
});

function cartao(cnpj: string): CnpjEnrichmentResult {
  return {
    cnpj,
    legalName: "PETROBRAS S.A.",
    tradeName: "PETROBRAS",
    cnaeCode: "0600001",
    cnaeDescription: "Extração de petróleo",
    cnaeSecondary: [],
    registrationStatus: "Ativa",
    registrationStatusReason: null,
    registrationStatusDate: null,
    legalNature: "Sociedade de economia mista",
    legalNatureCode: "2038",
    companySize: "Demais",
    companySizeCode: "05",
    address: null,
    municipalityIbgeCode: null,
    partners: [],
    branchType: "matriz",
    shareCapital: null,
    phones: [],
    email: null,
    openedOn: null,
    simplesStatus: null,
    meiStatus: null,
    taxRegimeHistory: [],
    provider: "brasilapi",
    observedAt: "2026-12-10T12:00:00.000Z",
    source: "brasilapi",
  } as CnpjEnrichmentResult;
}

describe("CRM-L11c: automação registro_criado e criação em lote", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  let companies: CompaniesService;
  let rules: AutomationRulesService;
  const http = () => request(app.getHttpAdapter().getInstance().server);

  const consultarFonte = vi.fn(async (digits: string) => cartao(digits));
  const fonte = {
    consultarFonte,
    tryEnrich: async (cnpj: string | null | undefined) =>
      cnpj ? consultarFonte(cnpj.replace(/\D/g, "")) : null,
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("l11c");
    user = await createSyntheticUser(org, "admin@l11c.test", "org_admin");
    const guard = {
      canActivate: (context: ExecutionContext) => {
        const req = context.switchToHttp().getRequest();
        req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
        req.authClaims = { email: user.email, sub: user.id };
        return true;
      },
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
        EnrichmentModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(guard)
      .overrideProvider(CnpjEnrichmentService)
      .useValue(fonte)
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
    companies = moduleRef.get(CompaniesService);
    rules = new AutomationRulesService(getAppDb());
  }, 90000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  const runsDaRegra = async (ruleId: string, companyId: string) =>
    (
      await withTenant(getAppDb(), tenantOf(org, user), (trx) =>
        trx
          .selectFrom("automation_runs")
          .select(["id"])
          .where("rule_id", "=", ruleId)
          .where("entity_id", "=", companyId)
          .execute(),
      )
    ).length;

  it("(1) criar pela tela: regra registro_criado dispara na criação enriquecida; 1 consulta à fonte", async () => {
    const regra = await rules.create(tenantOf(org, user), {
      name: "Empresa com este CNPJ",
      entityType: "company",
      triggerType: "registro_criado",
      condition: { field: "tax_id", op: "eq", value: "33.000.167/0001-01" },
      actionType: "criar_tarefa",
      actionPayload: { title: "Ligar" },
    });
    consultarFonte.mockClear();
    const res = await http()
      .post("/companies")
      .send({ name: "Petro L11c", taxId: "33.000.167/0001-01" });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    expect(await runsDaRegra(regra.id, id)).toBe(1);
    // Uma consulta por criação: o cartão obtido antes do insert é reaproveitado pelo run pós-insert.
    expect(consultarFonte).toHaveBeenCalledTimes(1);
    const col = await getMigratorDb()
      .selectFrom("companies")
      .select(["company_size", "cnae_code", "registration_status", "enriched_at"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(col).toMatchObject({
      company_size: "Demais",
      cnae_code: "0600001",
      registration_status: "Ativa",
    });
    expect(col.enriched_at).not.toBeNull();
  });

  it("(2) importar 3 empresas com CNPJ: 0 consultas à fonte, 3 empresas, nenhuma execução de enriquecimento", async () => {
    consultarFonte.mockClear();
    const csv = [
      "nome,cnpj",
      "Alfa,00.000.000/0001-91",
      "Beta,00.360.305/0001-04",
      "Gama,60.746.948/0001-12",
    ].join("\n");
    const r = await companies.importCsv(tenantOf(org, user), csv, { viewerEmail: user.email });
    expect(r.imported).toBe(3);
    expect(consultarFonte).toHaveBeenCalledTimes(0);
    const execucoes = await getMigratorDb()
      .selectFrom("enrichment_runs")
      .innerJoin("companies", "companies.id", "enrichment_runs.company_id")
      .select("enrichment_runs.id")
      .where("companies.origin", "=", "import-csv")
      .where("companies.organization_id", "=", org.id)
      .execute();
    expect(execucoes).toHaveLength(0);
  });
});
