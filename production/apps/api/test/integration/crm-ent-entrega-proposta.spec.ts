import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunityProductsModule } from "../../src/modules/opportunity-products/opportunity-products.module.js";
import { OpportunityProductsService } from "../../src/modules/opportunity-products/opportunity-products.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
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
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-ENT (07/12/2026) — a proposta do PreSales é ENTREGUE no CRM (versão integrada): aviso ao DONO
 * da oportunidade em pt-BR, situação "Entregue pelo Pre-Sales" (o status `enviada` do CRM não
 * muda), BOM aprovado sempre visível, rascunho marcado, reentrega que atualiza os campos.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-ent-${Date.now()}-${++contador}-abcdef`;
const brl = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

describe("CRM-ENT — entrega da proposta do PreSales no CRM", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let admin: SyntheticUser;
  let dono: SyntheticUser;
  let remetente: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  let produtos: OpportunityProductsService;
  const db = () => getMigratorDb();

  async function oportunidade(nome: string, comDono: boolean): Promise<string> {
    const id = await createSyntheticOpportunity(org, companyId, stage, nome);
    if (comDono) {
      await db()
        .updateTable("opportunities")
        .set({ owner_user_id: dono.id } as never)
        .where("id", "=", id)
        .execute();
    }
    return id;
  }

  async function demanda(opportunityId: string, ref: string, enviadaPor: string | null) {
    // o título do aviso usa o nome da oportunidade que o ENVELOPE da demanda carrega
    const { name } = await db()
      .selectFrom("opportunities")
      .select("name")
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: enviadaPor,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
  }

  const avisos = (userId: string) =>
    db()
      .selectFrom("notifications")
      .select(["title", "body", "route"])
      .where("user_id", "=", userId)
      .where("title", "like", "Proposta entregue pelo CMPCP%")
      .execute();

  const proposta = (extra: Record<string, unknown> = {}) => ({
    presales_proposal_id: `prop_${++contador}`,
    version: 1,
    status: "sent",
    proposal_type: "commercial",
    total_value: 1234.56,
    currency: "BRL",
    items: [],
    ...extra,
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-ent");
    stage = await createSyntheticPipelineStage(org);
    admin = await createSyntheticUser(org, "admin@ent.test", "org_admin");
    dono = await createSyntheticUser(org, "dono@ent.test", "member");
    remetente = await createSyntheticUser(org, "remetente@ent.test", "member");
    companyId = await createSyntheticCompany(org, "Empresa ENT");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
        OpportunityProductsModule,
      ],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
    produtos = moduleRef.get(OpportunityProductsService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("(a) a entrega avisa o DONO (pt-BR, versão e valor), o remetente se for outra pessoa, e admin NÃO", async () => {
    const op = await oportunidade("Projeto ENT-A", true);
    await demanda(op, "dem-ent-a", remetente.id);
    const r = await inbound.registrarProposta(par, "dem-ent-a", chave(), proposta());
    expect(r.status).toBe(201);

    const doDono = await avisos(dono.id);
    expect(doDono).toHaveLength(1);
    expect(doDono[0]?.title).toBe("Proposta entregue pelo CMPCP: Projeto ENT-A");
    expect(doDono[0]?.body).toBe(`Versão 1 · ${brl(1234.56)}`);
    expect(doDono[0]?.body).toMatch(/^Versão 1 · R\$\s1\.234,56$/u);
    expect(doDono[0]?.route).toBe(`/app/opportunities/${op}?tab=propostas`);
    expect(await avisos(remetente.id)).toHaveLength(1);
    expect(await avisos(admin.id)).toHaveLength(0);
  });

  it("(a) o dono que também enviou a demanda recebe UM aviso; sem dono, os admins recebem", async () => {
    const op = await oportunidade("Projeto ENT-A2", true);
    await demanda(op, "dem-ent-a2", dono.id);
    await inbound.registrarProposta(par, "dem-ent-a2", chave(), proposta());
    expect((await avisos(dono.id)).filter((a) => a.title.endsWith("ENT-A2"))).toHaveLength(1);

    const semDono = await oportunidade("Projeto ENT-A3", false);
    await demanda(semDono, "dem-ent-a3", null);
    await inbound.registrarProposta(par, "dem-ent-a3", chave(), proposta());
    const doAdmin = (await avisos(admin.id)).filter((a) => a.title.endsWith("ENT-A3"));
    expect(doAdmin).toHaveLength(1);
  });

  it("(a) proposta sem valor NÃO diz R$ 0,00; moeda certa; reentrega e evento não duplicam", async () => {
    const op = await oportunidade("Projeto ENT-A4", true);
    await demanda(op, "dem-ent-a4", null);
    const k = chave();
    await inbound.registrarProposta(
      par,
      "dem-ent-a4",
      k,
      proposta({ proposal_type: "technical", total_value: 0 }),
    );
    await inbound.registrarProposta(
      par,
      "dem-ent-a4",
      chave(),
      proposta({ version: 2, total_value: 0, status: "draft" }),
    );
    await inbound.registrarProposta(
      par,
      "dem-ent-a4",
      chave(),
      proposta({ version: 3, total_value: 1000, currency: "USD", status: "draft" }),
    );
    // replay da mesma chave: nada a mais
    await inbound.registrarProposta(
      par,
      "dem-ent-a4",
      k,
      proposta({ proposal_type: "technical", total_value: 0 }),
    );
    const corpos = (await avisos(dono.id))
      .filter((a) => a.title.endsWith("ENT-A4"))
      .map((a) => a.body)
      .sort();
    expect(corpos).toHaveLength(3);
    expect(corpos).toContain("Versão 1 · proposta técnica");
    // R2-07: total zero e sem item é "sem preço", nunca R$ 0,00.
    expect(corpos).toContain("Versão 2 · sem preço");
    expect(corpos.some((c) => /^Versão 3 · US\$\s1\.000,00$/u.test(c ?? ""))).toBe(true);
    expect(corpos.join("|")).not.toMatch(/R\$\s0,00|BRL|0\.00/u);

    // o evento proposal_sent da MESMA versão 2 não repete o aviso do dono
    const ev = await inbound.registrarEvento(par, "dem-ent-a4", chave(), {
      event: "proposal_sent",
      occurred_at: new Date().toISOString(),
      details: { proposal_version: 2 },
    });
    expect(ev.status).toBe(202);
    expect((await avisos(dono.id)).filter((a) => a.title.endsWith("ENT-A4"))).toHaveLength(3);
  });

  it("(b) status 'sent' vira enviada no CRM (valor do funil/relatório), com resumo 'Entregue pelo Pre-Sales'", async () => {
    const op = await oportunidade("Projeto ENT-B", true);
    await demanda(op, "dem-ent-b", null);
    await inbound.registrarProposta(par, "dem-ent-b", chave(), proposta());
    const p = await db()
      .selectFrom("proposals")
      .select(["status", "origin"])
      .where("opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    expect(p).toMatchObject({ status: "enviada", origin: "presales" });
    const o = await db()
      .selectFrom("opportunities")
      .select("latest_proposal_summary")
      .where("id", "=", op)
      .executeTakeFirstOrThrow();
    expect(o.latest_proposal_summary).toMatch(/^Proposta v1 • Entregue pelo CMPCP • R\$/u);
    expect(o.latest_proposal_summary).not.toMatch(/Enviada|enviada/);
  });

  it("(b) o evento proposal_sent diz 'Proposta entregue pelo Pre-Sales' e nunca 'enviada ao cliente'", async () => {
    const op = await oportunidade("Projeto ENT-B2", true);
    await demanda(op, "dem-ent-b2", null);
    await inbound.registrarEvento(par, "dem-ent-b2", chave(), {
      event: "proposal_sent",
      occurred_at: new Date().toISOString(),
    });
    const doDono = (await avisos(dono.id)).filter((a) => a.title.endsWith("ENT-B2"));
    expect(doDono).toHaveLength(1);
    const todos = await db()
      .selectFrom("notifications")
      .select("title")
      .where("title", "like", "%enviada ao cliente%")
      .execute();
    expect(todos).toHaveLength(0);
  });

  it("(f) BOM aprovado mostra os itens da entrega mesmo com valor igual; rascunho vira 'Virou Proposta'", async () => {
    const op = await oportunidade("Projeto ENT-F", true);
    await demanda(op, "dem-ent-f", null);
    const produto = await createSyntheticProduct(org, "Produto ENT", "100.00");
    const { code } = await db()
      .selectFrom("products")
      .select("code")
      .where("id", "=", produto)
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("opportunities")
      .set({ value: "1000.00" } as never)
      .where("id", "=", op)
      .execute();
    const rascunho = await db()
      .insertInto("opportunity_products")
      .values({
        organization_id: org.id,
        opportunity_id: op,
        product_id: produto,
        quantity: 2,
        estimated_price: "100.00",
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();

    const r = await inbound.registrarProposta(
      par,
      "dem-ent-f",
      chave(),
      proposta({
        total_value: 1000,
        status: "draft",
        items: [
          {
            code,
            description: "Licença",
            quantity: 2,
            unit_price: 500,
            discount_percent: 0,
            line_total: 1000,
          },
        ],
      }),
    );
    expect(r.status).toBe(201);

    const bom = await produtos.approvedBom(tenantOf(org, dono), dono.email, op);
    expect(bom.proposal?.items).toHaveLength(1);
    expect(bom.proposal?.items[0]?.externalCode).toBe(code);

    const marcado = await db()
      .selectFrom("opportunity_products")
      .select("promoted_proposal_id")
      .where("id", "=", rascunho.id)
      .executeTakeFirstOrThrow();
    expect(marcado.promoted_proposal_id).toBe(bom.proposal?.id);
  });

  it("(f) a reentrega da MESMA versão atualiza validade, condições, tipo, link e desconto por item", async () => {
    const op = await oportunidade("Projeto ENT-F2", true);
    await demanda(op, "dem-ent-f2", null);
    const base = {
      presales_proposal_id: "prop_reentrega",
      total_value: 900,
      items: [
        {
          description: "Item",
          quantity: 1,
          unit_price: 1000,
          discount_percent: 0,
          line_total: 900,
        },
      ],
      valid_until: "2026-12-31",
      payment_terms: "30 dias",
      delivery_terms: "10 dias",
      link: "https://presales.example/p/1",
    };
    await inbound.registrarProposta(par, "dem-ent-f2", chave(), proposta({ ...base }));
    const r = await inbound.registrarProposta(
      par,
      "dem-ent-f2",
      chave(),
      proposta({
        ...base,
        valid_until: "2027-01-31",
        payment_terms: "45 dias",
        proposal_type: "technical_commercial",
        link: "https://presales.example/p/1-v2",
        items: [{ ...base.items[0], discount_percent: 10 }],
      }),
    );
    expect(r.status).toBe(201);
    expect((r.corpo as { fields_updated?: string[] }).fields_updated).toEqual(
      expect.arrayContaining([
        "valid_until",
        "conditions",
        "payment_terms",
        "link",
        "proposal_type",
        "item_discount",
      ]),
    );
    const p = await db()
      .selectFrom("proposals")
      .innerJoin("presales_proposal_provenance as pv", "pv.proposal_id", "proposals.id")
      .select(["proposals.valid_until", "proposals.conditions", "pv.link", "pv.proposal_type"])
      .where("proposals.opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    expect(String(p.valid_until)).toContain("2027");
    expect(p.conditions).toContain("45 dias");
    expect(p.link).toBe("https://presales.example/p/1-v2");
    expect(p.proposal_type).toBe("technical_commercial");
    const item = await db()
      .selectFrom("proposal_items")
      .innerJoin("proposals", "proposals.id", "proposal_items.proposal_id")
      .select("proposal_items.discount_percent")
      .where("proposals.opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    expect(Number(item.discount_percent)).toBe(10);
    // o registro: o gatilho de auditoria de `proposals` guardou a mudança
    const auditoria = await db()
      .selectFrom("audit_log")
      .select("id")
      .where("entity_table", "=", "proposals")
      .where("action", "=", "update")
      .where("organization_id", "=", org.id)
      .execute();
    expect(auditoria.length).toBeGreaterThan(0);
  });

  it("(8) F3: oportunidade que já nasce com responsável → aviso sem 'atribua um responsável'", async () => {
    const semente = await oportunidade("Semente ENT", false);
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: semente,
        company_id: companyId,
        demand_ref: "semente-ent",
        sequence: 1,
        idempotency_key: "idem-semente-ent",
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "semente" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    const comDonoId = await createSyntheticCompany(org, "Empresa ENT com dono");
    await db()
      .updateTable("companies")
      .set({ owner_user_id: dono.id } as never)
      .where("id", "=", comDonoId)
      .execute();

    const comDono = await inbound.criarOportunidade(par, org.id, chave(), {
      crm_company_id: comDonoId,
      name: "PROJ-ENT-8A",
      presales_project_id: "p-ent-8a",
    });
    expect(comDono.status).toBe(201);
    const semDono = await inbound.criarOportunidade(par, org.id, chave(), {
      crm_company_id: companyId,
      name: "PROJ-ENT-8B",
      presales_project_id: "p-ent-8b",
    });
    expect(semDono.status).toBe(201);
    const titulos = (
      await db()
        .selectFrom("notifications")
        .select("title")
        .where("user_id", "=", admin.id)
        .where("title", "like", "Nova oportunidade%")
        .execute()
    ).map((t) => t.title);
    expect(titulos).toContain("Nova oportunidade vinda do CMPCP: PROJ-ENT-8A");
    expect(titulos).toContain(
      "Nova oportunidade vinda do CMPCP: PROJ-ENT-8B — atribua um responsável",
    );
  });
});
