import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AllExceptionsFilter } from "../../src/common/filters/all-exceptions.filter.js";
import { DbModule } from "../../src/db/db.module.js";
import type { CnpjEnrichmentResult } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.types.js";
import { CnpjEnrichmentService } from "../../src/modules/cnpj-enrichment/cnpj-enrichment.service.js";
import { CompaniesModule } from "../../src/modules/companies/companies.module.js";
import { CompaniesService } from "../../src/modules/companies/companies.service.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-L4 — quatro defeitos de empresas/oportunidades achados na gravação do vídeo. A fonte
 * externa (BrasilAPI via data-proxy) é SEMPRE simulada: nenhum teste aqui faz chamada de rede.
 */

const CNPJ = "33.000.167/0001-01";
const CNPJ_OUTRO = "11.222.333/0001-81";

function resultado(over: Partial<CnpjEnrichmentResult> = {}): CnpjEnrichmentResult {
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
    source: "brasilapi",
    ...over,
  } as CnpjEnrichmentResult;
}

afterAll(async () => {
  await closeTestDbConnections();
});

// ─── Item 1 — apagar/trocar o CNPJ leva embora o que veio dele ───────────────────────────────
describe("CRM-L4 item 1: trocar ou apagar o CNPJ limpa o enriquecimento que veio dele", () => {
  let org: SyntheticOrg;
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
    org = await createSyntheticOrg("l4-cnpj");
    user = await createSyntheticUser(org, "admin@l4.cmcrm", "org_admin");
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
  });

  const SOCIOS = [
    { name: "SÓCIA REAL DA PETROBRAS", kind: "pessoa-fisica", document: "***123456**" },
  ];

  /** Empresa que já foi enriquecida: colunas + proveniência por campo (brasilapi e manual). */
  async function empresaEnriquecida(nome: string) {
    const id = await createSyntheticCompany(org, nome, { taxId: CNPJ });
    const db = getMigratorDb();
    await db
      .updateTable("companies")
      .set({
        cnpj_root: "33000167",
        partners: JSON.stringify(SOCIOS),
        legal_name: "PETROBRAS S.A.",
        trade_name: "PETROBRAS",
        cnae_code: "0600001",
        cnae_description: "Extração de petróleo",
        registration_status: "Ativa",
        enrichment_source: "brasilapi",
        enriched_at: new Date().toISOString(),
      })
      .where("id", "=", id)
      .execute();
    const campo = (field_key: string, value: unknown, source: string, is_manual = false) =>
      db
        .insertInto("company_enrichment_fields")
        .values({
          organization_id: org.id,
          company_id: id,
          field_key,
          value: JSON.stringify(value),
          source,
          is_manual,
          confidence: "alta",
        } as never)
        .execute();
    await campo("partners", SOCIOS, "brasilapi");
    await campo("legalName", "PETROBRAS S.A.", "brasilapi");
    await campo("tradeName", "PETROBRAS", "brasilapi");
    await campo("cnaeCode", "0600001", "brasilapi");
    // Digitado pelo usuário: fica.
    await campo("registrationStatusReason", "conferido por telefone", "manual", true);
    return id;
  }

  const estado = async (id: string) => {
    const db = getMigratorDb();
    const empresa = await db
      .selectFrom("companies")
      .select([
        "partners",
        "legal_name as legalName",
        "trade_name as tradeName",
        "cnae_code as cnaeCode",
        "registration_status as registrationStatus",
        "enrichment_source as enrichmentSource",
        "enriched_at as enrichedAt",
        "name",
      ])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    const campos = await db
      .selectFrom("company_enrichment_fields")
      .select(["field_key as key", "source"])
      .where("company_id", "=", id)
      .execute();
    return { empresa, chaves: campos.map((c) => c.key).sort() };
  };

  it("(a) apagar o CNPJ: sócios, razão/fantasia e campos da fonte saem; o digitado fica", async () => {
    const id = await empresaEnriquecida("Litoral Energia Ltda");
    const res = await http().patch(`/companies/${id}`).send({ taxId: "" });
    expect(res.status).toBe(200);
    const { empresa, chaves } = await estado(id);
    expect(empresa.partners).toEqual([]);
    expect(JSON.stringify(empresa)).not.toContain("SÓCIA REAL");
    expect(empresa.legalName).toBeNull();
    expect(empresa.tradeName).toBeNull();
    expect(empresa.cnaeCode).toBeNull();
    expect(empresa.registrationStatus).toBeNull();
    expect(empresa.enrichmentSource).toBeNull();
    expect(empresa.enrichedAt).toBeNull();
    expect(empresa.name).toBe("Litoral Energia Ltda");
    expect(chaves).toEqual(["registrationStatusReason"]);
  });

  it("(b) trocar por OUTRO CNPJ também limpa; regravar o MESMO CNPJ (só formato) não mexe", async () => {
    const id = await empresaEnriquecida("Empresa que troca de CNPJ");
    const igual = await http().patch(`/companies/${id}`).send({ taxId: "33000167000101" });
    expect(igual.status).toBe(200);
    expect((await estado(id)).empresa.partners).toEqual(SOCIOS);
    expect((await estado(id)).chaves).toContain("partners");

    const troca = await http().patch(`/companies/${id}`).send({ taxId: CNPJ_OUTRO });
    expect(troca.status).toBe(200);
    const { empresa, chaves } = await estado(id);
    expect(empresa.partners).toEqual([]);
    expect(empresa.enrichedAt).toBeNull();
    expect(chaves).toEqual(["registrationStatusReason"]);
  });

  it("(c) edição sem taxId não toca no enriquecimento", async () => {
    const id = await empresaEnriquecida("Empresa que só muda o setor");
    const res = await http().patch(`/companies/${id}`).send({ sector: "Energia" });
    expect(res.status).toBe(200);
    const { empresa, chaves } = await estado(id);
    expect(empresa.partners).toEqual(SOCIOS);
    expect(chaves).toContain("partners");
  });
});

// ─── Item 2 — vínculo econômico só considera empresa ativa ───────────────────────────────────
describe("CRM-L4 item 2: sugestão de vínculo econômico ignora empresa arquivada", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let service: CompaniesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("l4-vinculo");
    user = await createSyntheticUser(org, "admin@l4-vinculo.cmcrm", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        CompaniesModule,
      ],
    })
      .overrideProvider(CnpjEnrichmentService)
      .useValue({
        lookup: async () => resultado({ cnpj: "33000167000101" }),
        tryEnrich: async () => null,
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(CompaniesService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  it("filial ARQUIVADA da mesma raiz não vira 'mesma empresa'; a ATIVA continua virando", async () => {
    const arquivada = await createSyntheticCompany(org, "Filial arquivada", {
      taxId: "33.000.167/0002-92",
    });
    await getMigratorDb()
      .updateTable("companies")
      .set({ cnpj_root: "33000167", archived_at: new Date().toISOString() })
      .where("id", "=", arquivada)
      .execute();

    const semAtiva = await service.analyzeCnpj(tenantOf(org, user), user.email, CNPJ);
    expect(semAtiva.verdict).toBe("sem-vinculo");
    expect(semAtiva.sameRootCompanies).toEqual([]);

    const ativa = await createSyntheticCompany(org, "Filial ativa", {
      taxId: "33.000.167/0003-73",
    });
    await getMigratorDb()
      .updateTable("companies")
      .set({ cnpj_root: "33000167" })
      .where("id", "=", ativa)
      .execute();
    const comAtiva = await service.analyzeCnpj(tenantOf(org, user), user.email, CNPJ);
    expect(comAtiva.verdict).toBe("mesma-empresa");
    expect(comAtiva.sameRootCompanies.map((c) => c.id)).toEqual([ativa]);
  });
});

// ─── Item 3 — empresa criada pela integração é enriquecida igual à da tela ───────────────────
describe("CRM-L4 item 3: POST /companies da integração F3 enriquece como a tela", () => {
  let org: SyntheticOrg;
  let service: PresalesInboundService;
  let app: NestFastifyApplication;
  // CRM-L11b: a criação pela integração consulta a fonte por `consultarFonte` (caminho único).
  const consultarFonte = vi.fn();
  const par = {} as VerifiedPair;

  beforeAll(async () => {
    org = await createSyntheticOrg("l4-inbound");
    await createSyntheticUser(org, "admin@l4-inbound.cmcrm", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    const empresaSemente = await createSyntheticCompany(org, "Semente L4");
    const opp = await createSyntheticOpportunity(org, empresaSemente, stage, "Semente");
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: empresaSemente,
        demand_ref: "semente-l4",
        sequence: 1,
        idempotency_key: "idem-semente-l4",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
      ],
    })
      .overrideProvider(CnpjEnrichmentService)
      .useValue({ tryEnrich: async () => null, consultarFonte })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(PresalesInboundService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  const linha = (id: string) =>
    getMigratorDb()
      .selectFrom("companies")
      .select([
        "trade_name as tradeName",
        "legal_name as legalName",
        "cnae_code as cnaeCode",
        "enrichment_source as enrichmentSource",
        "enriched_at as enrichedAt",
      ])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("grava o mesmo conjunto de colunas da tela (inclui nome fantasia)", async () => {
    consultarFonte.mockReset();
    consultarFonte.mockResolvedValue(resultado({ cnpj: "07689002000189", tradeName: "EMBRAER" }));
    const res = await service.criarEmpresa(par, org.id, "idem-l4-embraer-01", {
      name: "Embraer S.A.",
      tax_id: "07689002000189",
    });
    expect(res.status).toBe(201);
    const id = (res.corpo as { crm_company_id: string }).crm_company_id;
    const row = await linha(id);
    expect(row.tradeName).toBe("EMBRAER");
    expect(row.cnaeCode).toBe("0600001");
    expect(row.enrichmentSource).toBe("brasilapi");
    expect(row.enrichedAt).not.toBeNull();
  });

  it("fonte indisponível: empresa nasce sem enriquecimento (1 consulta, run 'falha'); repetir a chave não consulta de novo", async () => {
    consultarFonte.mockReset();
    consultarFonte.mockRejectedValue(new Error("fonte fora do ar"));
    const res = await service.criarEmpresa(par, org.id, "idem-l4-retry-0001", {
      name: "Empresa que pegou a fonte fora",
      tax_id: "11222333000181",
    });
    expect(res.status).toBe(201);
    const id = (res.corpo as { crm_company_id: string }).crm_company_id;
    expect((await linha(id)).enrichedAt).toBeNull();
    expect(consultarFonte).toHaveBeenCalledTimes(1);

    // Mesma chave de idempotência: devolve a resposta guardada e NÃO consulta a fonte de novo.
    const repetida = await service.criarEmpresa(par, org.id, "idem-l4-retry-0001", {
      name: "Empresa que pegou a fonte fora",
      tax_id: "11222333000181",
    });
    expect((repetida.corpo as { crm_company_id: string }).crm_company_id).toBe(id);
    expect(consultarFonte).toHaveBeenCalledTimes(1);
  });
});

describe("CRM-L4 item 4: busca de oportunidades casa com o nome da empresa, dentro do recorte", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let service: OpportunitiesService;

  beforeAll(async () => {
    org = await createSyntheticOrg("l4-busca");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  it("acha pelo nome e pelo nome fantasia da empresa; não devolve opp fora do recorte do usuário", async () => {
    const stage = await createSyntheticPipelineStage(org);
    const admin = await createSyntheticUser(org, "admin@l4-busca.cmcrm", "org_admin");
    const preVendas = await createSyntheticUser(org, "pre@l4-busca.cmcrm", "member");
    await assignProfileBySlug(org, preVendas.id, "pre-vendas");

    const empresa = await createSyntheticCompany(org, "Petrobras Distribuidora");
    await getMigratorDb()
      .updateTable("companies")
      .set({ trade_name: "BR Combustíveis" })
      .where("id", "=", empresa)
      .execute();
    const outra = await createSyntheticCompany(org, "Outra Empresa");

    const naEmpresa = await createSyntheticOpportunity(
      org,
      empresa,
      stage,
      "Contrato de manutenção",
    );
    const naOutra = await createSyntheticOpportunity(org, outra, stage, "Contrato de manutenção 2");
    const doOutroUsuario = await createSyntheticOpportunity(
      org,
      empresa,
      stage,
      "Projeto sigiloso",
    );
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: admin.id })
      .where("id", "in", [doOutroUsuario])
      .execute();

    const porNome = await service.list(tenantOf(org, admin), admin.email, "Petrobras");
    expect(porNome.map((o) => o.id).sort()).toEqual([naEmpresa, doOutroUsuario].sort());
    expect(porNome.map((o) => o.id)).not.toContain(naOutra);

    const porFantasia = await service.list(tenantOf(org, admin), admin.email, "br combustiveis");
    expect(porFantasia.map((o) => o.id).sort()).toEqual([naEmpresa, doOutroUsuario].sort());

    // Pré-vendas só enxerga o que é dele: a busca pelo nome da empresa NÃO vaza a opp dos outros.
    const doPreVendas = await service.list(tenantOf(org, preVendas), preVendas.email, "Petrobras");
    expect(doPreVendas).toEqual([]);

    // Busca pelo título continua funcionando.
    const porTitulo = await service.list(tenantOf(org, admin), admin.email, "manutenção");
    expect(porTitulo.map((o) => o.id)).toContain(naEmpresa);
  });
});
