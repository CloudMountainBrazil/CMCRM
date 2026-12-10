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
import { OpportunityProductsModule } from "../../src/modules/opportunity-products/opportunity-products.module.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProduct,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-L10 (reteste HML70). Item 1: a proposta LOCAL (a que "Promover a Proposta" cria) tem como
 * ser descartada — `POST /proposals/:id/discard`, mesma regra do Pre-Sales (só rascunho). Item 2:
 * TROCAR o CNPJ de uma empresa enriquece o novo, como na criação. Fonte (BrasilAPI) simulada.
 */
afterAll(async () => {
  await closeTestDbConnections();
});

async function montar(
  org: SyntheticOrg,
  quem: () => SyntheticUser,
  modulo: unknown,
  enriquecimento?: unknown,
) {
  const guard = {
    canActivate: (context: ExecutionContext) => {
      const u = quem();
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: u.id, actorUserId: u.id };
      req.authClaims = { email: u.email, sub: u.id };
      return true;
    },
  };
  let b = Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      modulo as never,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(guard);
  if (enriquecimento) b = b.overrideProvider(CnpjEnrichmentService).useValue(enriquecimento);
  const app = (await b.compile()).createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
  );
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(
    new AllExceptionsFilter({ setContext: vi.fn(), error: vi.fn(), warn: vi.fn() } as never),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("CRM-L10 item 1: descartar a proposta local", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let leitor: SyntheticUser;
  let atual: SyntheticUser;
  let app: NestFastifyApplication;
  let companyId: string;
  const http = () => request(app.getHttpAdapter().getInstance().server);
  const db = () => getMigratorDb();

  beforeAll(async () => {
    org = await createSyntheticOrg("l10-disc");
    admin = await createSyntheticUser(org, "admin@l10-disc.test", "org_admin");
    leitor = await createSyntheticUser(org, "leitor@l10-disc.test", "member");
    await db()
      .updateTable("users")
      .set({ permission_profile_id: null } as never)
      .where("id", "=", leitor.id)
      .execute();
    atual = admin;
    companyId = await createSyntheticCompany(org, "Empresa L10");
    app = await montar(org, () => atual, OpportunityProductsModule);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  async function promovida(nome: string) {
    const stage = await createSyntheticPipelineStage(org);
    const op = await createSyntheticOpportunity(org, companyId, stage, nome);
    const rascunhos: string[] = [];
    for (const n of [1, 2]) {
      const prod = await createSyntheticProduct(org, `Produto ${nome}-${n}`, "100.00");
      const r = await db()
        .insertInto("opportunity_products")
        .values({
          organization_id: org.id,
          opportunity_id: op,
          product_id: prod,
          quantity: 1,
          estimated_price: "100.00",
        } as never)
        .returning("id")
        .executeTakeFirstOrThrow();
      rascunhos.push(r.id);
    }
    const res = await http().post(`/opportunity-products/promote?opportunityId=${op}`);
    expect(res.status).toBe(201);
    return { op, proposalId: res.body.id as string, rascunhos };
  }

  const marca = (id: string) =>
    db()
      .selectFrom("opportunity_products")
      .select(["promoted_proposal_id as proposta", "promoted_at as em"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  it("(a) rascunho local: descarta; itens voltam a rascunho; resumo sai; auditoria registra; nada é apagado", async () => {
    const { op, proposalId, rascunhos } = await promovida("L10 a");
    expect((await marca(rascunhos[0])).proposta).toBe(proposalId);

    const res = await http().post(`/proposals/${proposalId}/discard`);
    expect(res.status).toBe(201);
    expect(res.body.presalesDiscardedAt).toBeTruthy();

    for (const r of rascunhos) expect(await marca(r)).toEqual({ proposta: null, em: null });
    const opp = await db()
      .selectFrom("opportunities")
      .select("latest_proposal_summary as resumo")
      .where("id", "=", op)
      .executeTakeFirstOrThrow();
    expect(opp.resumo).toBeNull();
    // a proposta e os itens continuam (descarte é marca, não exclusão)
    const itens = await db()
      .selectFrom("proposal_items")
      .select("id")
      .where("proposal_id", "=", proposalId)
      .execute();
    expect(itens).toHaveLength(2);
    const auditoria = await db()
      .selectFrom("audit_log")
      .select("id")
      .where("entity_table", "=", "proposals")
      .where("entity_id", "=", proposalId)
      .where("action", "=", "update")
      .execute();
    expect(auditoria.length).toBeGreaterThanOrEqual(1);

    // reentrada: 409, e a proposta descartada não é enviada nem editada
    expect((await http().post(`/proposals/${proposalId}/discard`)).status).toBe(409);
    expect((await http().patch(`/proposals/${proposalId}`).send({ conditions: "x" })).status).toBe(
      409,
    );
    // promover de novo cria versão nova com os mesmos itens de rascunho
    const outra = await http().post(`/opportunity-products/promote?opportunityId=${op}`);
    expect(outra.status).toBe(201);
    expect(outra.body.id).not.toBe(proposalId);
  });

  it("(b) a regra do Pre-Sales: enviada/aceita não descarta (409); a que veio do Pre-Sales é 400", async () => {
    const { proposalId } = await promovida("L10 b");
    await db()
      .updateTable("proposals")
      .set({ status: "enviada" } as never)
      .where("id", "=", proposalId)
      .execute();
    const res = await http().post(`/proposals/${proposalId}/discard`);
    expect(res.status).toBe(409);
    const linha = await db()
      .selectFrom("proposals")
      .select("presales_discarded_at as d")
      .where("id", "=", proposalId)
      .executeTakeFirstOrThrow();
    expect(linha.d).toBeNull();

    const { proposalId: doPresales } = await promovida("L10 b2");
    await db()
      .updateTable("proposals")
      .set({ origin: "presales" } as never)
      .where("id", "=", doPresales)
      .execute();
    expect((await http().post(`/proposals/${doPresales}/discard`)).status).toBe(400);
  });

  it("(c) quem só lê recebe 403 e nada muda", async () => {
    const { proposalId } = await promovida("L10 c");
    atual = leitor;
    try {
      expect((await http().post(`/proposals/${proposalId}/discard`)).status).toBe(403);
    } finally {
      atual = admin;
    }
    const linha = await db()
      .selectFrom("proposals")
      .select("presales_discarded_at as d")
      .where("id", "=", proposalId)
      .executeTakeFirstOrThrow();
    expect(linha.d).toBeNull();
  });
});

describe("CRM-L10 item 2: trocar o CNPJ enriquece o novo", () => {
  const ANTIGO = "33.000.167/0001-01";
  const NOVO = "00.000.000/0001-91";
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let app: NestFastifyApplication;
  let fonteFora = false;
  const consultas: string[] = [];
  const http = () => request(app.getHttpAdapter().getInstance().server);
  const cartaoDa = async (cnpj: string | null | undefined) => {
    consultas.push(String(cnpj));
    if (fonteFora || !cnpj) return null;
    return {
      cnpj,
      legalName: "BANCO NOVO S.A.",
      tradeName: "BANCO NOVO",
      cnaeCode: "6422100",
      cnaeDescription: "Bancos múltiplos",
      cnaeSecondary: [],
      registrationStatus: "ATIVA",
      legalNature: "Sociedade Anônima",
      companySize: "DEMAIS",
      address: null,
      partners: [{ name: "SOCIO NOVO", qualification: "Diretor" }],
      source: "brasilapi",
      // O orquestrador (`fieldsFromBrasilApi`) lê o cartão inteiro, como o da fonte real.
      registrationStatusReason: null,
      registrationStatusDate: null,
      legalNatureCode: null,
      companySizeCode: null,
      municipalityIbgeCode: null,
      branchType: null,
      shareCapital: null,
      phones: [],
      email: null,
      openedOn: null,
      simplesStatus: null,
      meiStatus: null,
      taxRegimeHistory: [],
      provider: "brasilapi",
      observedAt: null,
    };
  };
  // CRM-L11b: a troca de CNPJ consulta pela `consultarFonte` do serviço de CNPJ (caminho único).
  const fonte = {
    tryEnrich: cartaoDa,
    consultarFonte: async (digits: string) => {
      const c = await cartaoDa(digits);
      if (!c) throw new Error("fonte fora do ar");
      return c;
    },
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("l10-cnpj");
    user = await createSyntheticUser(org, "admin@l10-cnpj.test", "org_admin");
    app = await montar(org, () => user, CompaniesModule, fonte);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
  });

  const cartao = (id: string) =>
    getMigratorDb()
      .selectFrom("companies")
      .select([
        "tax_id as taxId",
        "cnae_code as cnae",
        "registration_status as situacao",
        "trade_name as fantasia",
        "enriched_at as enriquecidaEm",
        "enrichment_source as fonte",
      ])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  async function empresaComCartaoAntigo(nome: string) {
    const id = await createSyntheticCompany(org, nome, { taxId: ANTIGO });
    await getMigratorDb()
      .updateTable("companies")
      .set({
        cnae_code: "0000000",
        registration_status: "BAIXADA",
        enrichment_source: "brasilapi",
        enriched_at: new Date().toISOString(),
      } as never)
      .where("id", "=", id)
      .execute();
    return id;
  }

  it("(a) trocar o CNPJ: sai o cartão antigo e entra o do novo, na resposta e no banco", async () => {
    const id = await empresaComCartaoAntigo("Troca L10");
    const res = await http().patch(`/companies/${id}`).send({ taxId: NOVO });
    expect(res.status).toBe(200);
    expect(consultas).toContain("00000000000191");
    const depois = await cartao(id);
    expect(depois).toMatchObject({ taxId: NOVO, cnae: "6422100", situacao: "ATIVA" });
    expect(depois.fantasia).toBe("BANCO NOVO");
    expect(depois.enriquecidaEm).not.toBeNull();
    expect(res.body.cnaeCode).toBe("6422100");
  });

  it("(b) apagar o CNPJ não consulta a fonte; fonte fora do ar não bloqueia o salvamento", async () => {
    const apagada = await empresaComCartaoAntigo("Apaga L10");
    consultas.length = 0;
    expect((await http().patch(`/companies/${apagada}`).send({ taxId: "" })).status).toBe(200);
    expect(consultas).toHaveLength(0);
    expect((await cartao(apagada)).cnae).toBeNull();

    const fora = await empresaComCartaoAntigo("Fonte fora L10");
    fonteFora = true;
    try {
      const res = await http().patch(`/companies/${fora}`).send({ taxId: "11.222.333/0001-81" });
      expect(res.status).toBe(200);
    } finally {
      fonteFora = false;
    }
    const depois = await cartao(fora);
    expect(depois.taxId).toBe("11.222.333/0001-81");
    expect(depois.cnae).toBeNull();
    expect(depois.enriquecidaEm).toBeNull();
  });
});
