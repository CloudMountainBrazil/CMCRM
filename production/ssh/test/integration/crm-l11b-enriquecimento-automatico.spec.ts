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
import type { CnpjEnrichmentResult } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.types.js";
import { CnpjLookupUnavailableError } from "../../src/modules/cnpj-enrichment/data-proxy.client.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { EnrichmentModule } from "../../src/modules/enrichment/enrichment.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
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

/**
 * CRM-L11b — o enriquecimento AUTOMÁTICO (criação pela tela, criação pela integração F3, troca de
 * CNPJ) passa pelo mesmo serviço do "Enriquecer agora": cria `enrichment_runs` e grava
 * `company_enrichment_fields`, que é o que o painel da ficha lê. Fonte (data-proxy) simulada.
 */
afterAll(async () => {
  await closeTestDbConnections();
});

const CNPJ_A = "33.000.167/0001-01";
const CNPJ_B = "00.000.000/0001-91";

function cartao(over: Partial<CnpjEnrichmentResult> = {}): CnpjEnrichmentResult {
  return {
    cnpj: "33000167000101",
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
    ...over,
  } as CnpjEnrichmentResult;
}

describe("CRM-L11b: enriquecimento automático grava execução e campos", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  let fonteFora = false;
  const par = {} as VerifiedPair;
  const http = () => request(app.getHttpAdapter().getInstance().server);

  const consultarFonte = vi.fn(async (digits: string) => {
    if (fonteFora) throw new CnpjLookupUnavailableError("fonte fora do ar");
    if (digits === "00000000000191")
      return cartao({
        cnpj: digits,
        legalName: "BANCO NOVO S.A.",
        tradeName: "BANCO NOVO",
        cnaeCode: "6422100",
      });
    return cartao({
      cnpj: digits,
      partners: [{ name: "SOCIO TELA", qualification: "Diretor" }],
    } as never);
  });
  const fonte = {
    consultarFonte,
    tryEnrich: async (cnpj: string | null | undefined) => {
      if (fonteFora || !cnpj) return null;
      return consultarFonte(cnpj.replace(/\D/g, ""));
    },
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("l11b");
    user = await createSyntheticUser(org, "admin@l11b.test", "org_admin");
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
        PresalesInboundModule,
        PresalesModule,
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

    // A F3 precisa de uma demanda existente na organização para resolver o tenant.
    const stage = await createSyntheticPipelineStage(org);
    const semente = await createSyntheticCompany(org, "Semente L11b");
    const opp = await createSyntheticOpportunity(org, semente, stage, "Semente");
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: semente,
        demand_ref: "semente-l11b",
        sequence: 1,
        idempotency_key: "idem-semente-l11b",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
  }, 90000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  const db = () => getMigratorDb();
  const campos = (id: string) =>
    db()
      .selectFrom("company_enrichment_fields")
      .select(["field_key as chave", "value", "is_manual as manual"])
      .where("company_id", "=", id)
      .execute();
  const execucoes = (id: string) =>
    db()
      .selectFrom("enrichment_runs")
      .select(["status", "trigger_type as gatilho", "sources", "fields_written as gravados"])
      .where("company_id", "=", id)
      .orderBy("started_at")
      .execute();
  const colunas = (id: string) =>
    db()
      .selectFrom("companies")
      .select([
        "legal_name as razao",
        "trade_name as fantasia",
        "cnae_code as cnae",
        "enriched_at as em",
        "last_enrichment_run_id as ultimaExecucao",
      ])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("(1) criar pela tela: há execução, campos e o GET do painel traz os dados", async () => {
    const res = await http().post("/companies").send({ name: "Tela L11b", taxId: CNPJ_A });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    const runs = await execucoes(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ gatilho: "criacao", status: "concluido" });
    expect(runs[0]?.sources).toEqual(["brasilapi"]);
    const fs = await campos(id);
    expect(fs.map((f) => f.chave)).toEqual(expect.arrayContaining(["legalName", "cnaeCode"]));
    const col = await colunas(id);
    expect(col).toMatchObject({ razao: "PETROBRAS S.A.", fantasia: "PETROBRAS", cnae: "0600001" });
    expect(col.em).not.toBeNull();
    expect(col.ultimaExecucao).not.toBeNull();
    expect(res.body.cnaeCode).toBe("0600001");
    const painel = await http().get(`/companies/${id}/enrichment`);
    expect(painel.status).toBe(200);
    expect(painel.body.fields.length).toBeGreaterThan(0);
    expect(painel.body.latestRun.triggerType).toBe("criacao");
  });

  it("(2) criar pela integração F3: mesma execução e mesmos campos", async () => {
    const res = await new Promise<{ status: number; corpo: unknown }>((resolve, reject) =>
      app
        .get(PresalesInboundService)
        .criarEmpresa(par, org.id, "idem-l11b-f3-0001", {
          name: "F3 L11b",
          tax_id: "07689002000189",
        })
        .then(resolve, reject),
    );
    expect(res.status).toBe(201);
    const id = (res.corpo as { crm_company_id: string }).crm_company_id;
    const runs = await execucoes(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ gatilho: "criacao", status: "concluido" });
    expect((await campos(id)).length).toBeGreaterThan(0);
    expect((await colunas(id)).fantasia).toBe("PETROBRAS");
    const painel = await http().get(`/companies/${id}/enrichment`);
    expect(painel.body.fields.length).toBeGreaterThan(0);
  });

  it("(3) trocar o CNPJ: novo run e campos do CNPJ novo; os do antigo saem", async () => {
    const id = await createSyntheticCompany(org, "Troca L11b", { taxId: CNPJ_A });
    await db()
      .insertInto("company_enrichment_fields")
      .values({
        organization_id: org.id,
        company_id: id,
        field_key: "legalName",
        value: JSON.stringify("RAZAO ANTIGA"),
        source: "brasilapi",
        is_manual: false,
      } as never)
      .execute();
    const res = await http().patch(`/companies/${id}`).send({ taxId: CNPJ_B });
    expect(res.status).toBe(200);
    const runs = await execucoes(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ gatilho: "troca_cnpj", status: "concluido" });
    const fs = await campos(id);
    const razao = fs.find((f) => f.chave === "legalName");
    expect(razao?.value).toBe("BANCO NOVO S.A.");
    expect(fs.find((f) => f.chave === "cnaeCode")?.value).toBe("6422100");
    expect((await colunas(id)).cnae).toBe("6422100");
  });

  it("(4) fonte fora: salva sem campos, run registrado como falha; 'Enriquecer agora' funciona", async () => {
    fonteFora = true;
    let id: string;
    try {
      const res = await http()
        .post("/companies")
        .send({ name: "Fora L11b", taxId: "11.222.333/0001-81" });
      expect(res.status).toBe(201);
      id = res.body.id as string;
    } finally {
      fonteFora = false;
    }
    expect(await campos(id)).toHaveLength(0);
    const runs = await execucoes(id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ gatilho: "criacao", status: "falha" });
    expect((await colunas(id)).em).toBeNull();

    const manual = await http().post(`/companies/${id}/enrichment/run`).send({});
    expect(manual.status).toBe(201);
    expect(manual.body.triggerType).toBe("manual");
    expect((await campos(id)).length).toBeGreaterThan(0);
  });
});
