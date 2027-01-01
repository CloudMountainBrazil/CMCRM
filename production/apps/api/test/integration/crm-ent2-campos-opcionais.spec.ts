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
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-ENT2 (07/12/2026) — campos OPCIONAIS novos da proposta entregue pelo CMPCP (migration 0151):
 * gravados, devolvidos pela API (BOM aprovado e detalhe da proposta), atualizados na reentrega da
 * mesma versão, recusados com 422 quando o tipo vem errado, e margem/custo/markup ignorados.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-ent2-${Date.now()}-${++contador}-abcdef`;

const itemNovo = {
  code: "SW-24P",
  description: "Switch 24 portas PoE",
  quantity: 2,
  unit_price: 1000,
  discount_percent: 0,
  line_total: 2000,
  part_number: "JL255A",
  manufacturer: "HPE Aruba",
  unit: "un",
  category: "Redes",
  specification: "24x 1GbE PoE+ ; 4x SFP ; L3 lite",
  confidence: 0.92,
  tax_percent: 27.65,
  taxes: { icms: 18, ipi: 5, pis_cofins: 9.25, iss: 0, st: false },
};

describe("CRM-ENT2 — campos opcionais da proposta entregue", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let dono: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  let produtos: OpportunityProductsService;
  const db = () => getMigratorDb();

  async function oportunidadeComDemanda(ref: string): Promise<string> {
    const op = await createSyntheticOpportunity(org, companyId, stage, `Projeto ${ref}`);
    await db()
      .updateTable("opportunities")
      .set({ owner_user_id: dono.id } as never)
      .where("id", "=", op)
      .execute();
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: op,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: `Projeto ${ref}` } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    return op;
  }

  const proposta = (extra: Record<string, unknown> = {}) => ({
    presales_proposal_id: `prop_ent2_${++contador}`,
    version: 1,
    status: "sent",
    proposal_type: "commercial",
    total_value: 2000,
    currency: "BRL",
    items: [{ ...itemNovo }],
    ...extra,
  });

  const raiz = {
    tax_included: true,
    delivery_days: 45,
    commercial_assumptions: "Instalação em horário comercial.",
    exclusions: "Cabeamento estruturado.",
    bom_source: "pricing_sheet",
  };

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-ent2");
    stage = await createSyntheticPipelineStage(org);
    dono = await createSyntheticUser(org, "dono@ent2.test", "member");
    companyId = await createSyntheticCompany(org, "Empresa ENT2");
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

  const linhaDoItem = (op: string) =>
    db()
      .selectFrom("proposal_items")
      .innerJoin("proposals", "proposals.id", "proposal_items.proposal_id")
      .selectAll("proposal_items")
      .where("proposals.opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
  const origemDa = (op: string) =>
    db()
      .selectFrom("presales_proposal_provenance as pv")
      .innerJoin("proposals", "proposals.id", "pv.proposal_id")
      .select([
        "pv.tax_included",
        "pv.delivery_days",
        "pv.commercial_assumptions",
        "pv.exclusions",
        "pv.bom_source",
      ])
      .where("proposals.opportunity_id", "=", op)
      .executeTakeFirstOrThrow();

  it("(a) envelope com os campos novos: gravados no banco e devolvidos pelo BOM aprovado", async () => {
    const op = await oportunidadeComDemanda("dem-ent2-a");
    const r = await inbound.registrarProposta(par, "dem-ent2-a", chave(), proposta(raiz));
    expect(r.status).toBe(201);

    const item = await linhaDoItem(op);
    expect(item.part_number).toBe("JL255A");
    expect(item.manufacturer).toBe("HPE Aruba");
    expect(item.unit).toBe("un");
    expect(item.category).toBe("Redes");
    expect(item.specification).toBe("24x 1GbE PoE+ ; 4x SFP ; L3 lite");
    expect(Number(item.confidence)).toBeCloseTo(0.92, 4);
    expect(Number(item.tax_percent)).toBeCloseTo(27.65, 2);
    expect(item.taxes).toEqual({ icms: 18, ipi: 5, pis_cofins: 9.25, iss: 0, st: false });

    const origem = await origemDa(op);
    expect(origem).toEqual({
      tax_included: true,
      delivery_days: 45,
      commercial_assumptions: "Instalação em horário comercial.",
      exclusions: "Cabeamento estruturado.",
      bom_source: "pricing_sheet",
    });

    // exibido: o que a aba Produtos (BOM) e a aba Propostas leem
    const bom = await produtos.approvedBom(tenantOf(org, dono), dono.email, op);
    const p = bom.proposal as unknown as {
      items: Array<Record<string, unknown>>;
      presales: Record<string, unknown>;
    };
    expect(p.items[0]).toMatchObject({
      partNumber: "JL255A",
      manufacturer: "HPE Aruba",
      unit: "un",
      category: "Redes",
      specification: "24x 1GbE PoE+ ; 4x SFP ; L3 lite",
      taxPercent: "27.65",
      taxes: { icms: 18, ipi: 5, pis_cofins: 9.25, iss: 0, st: false },
    });
    expect(p.presales).toMatchObject({
      taxIncluded: true,
      deliveryDays: 45,
      commercialAssumptions: "Instalação em horário comercial.",
      exclusions: "Cabeamento estruturado.",
      bomSource: "pricing_sheet",
    });
  });

  it("(b) envelope SEM os campos (v1 de hoje): continua igual, tudo NULL — nunca zero", async () => {
    const op = await oportunidadeComDemanda("dem-ent2-b");
    const r = await inbound.registrarProposta(
      par,
      "dem-ent2-b",
      chave(),
      proposta({
        items: [
          {
            code: "X",
            description: "Item v1",
            quantity: 1,
            unit_price: 10,
            discount_percent: 0,
            line_total: 10,
          },
        ],
        total_value: 10,
      }),
    );
    expect(r.status).toBe(201);
    const item = await linhaDoItem(op);
    for (const c of [
      "part_number",
      "manufacturer",
      "unit",
      "category",
      "specification",
      "confidence",
      "tax_percent",
      "taxes",
    ] as const) {
      expect(item[c]).toBeNull();
    }
    const origem = await origemDa(op);
    expect(Object.values(origem).every((v) => v === null)).toBe(true);
    const bom = await produtos.approvedBom(tenantOf(org, dono), dono.email, op);
    expect(bom.proposal).not.toBeNull();
  });

  it("(c) mesma versão com SÓ os campos novos alterados: atualiza (não é 409) e avisa em fields_updated", async () => {
    const op = await oportunidadeComDemanda("dem-ent2-c");
    const base = proposta(raiz);
    expect((await inbound.registrarProposta(par, "dem-ent2-c", chave(), base)).status).toBe(201);

    const r = await inbound.registrarProposta(
      par,
      "dem-ent2-c",
      chave(),
      proposta({
        ...raiz,
        presales_proposal_id: base.presales_proposal_id,
        delivery_days: 60,
        tax_included: false,
        exclusions: "Cabeamento e infraestrutura civil.",
        items: [{ ...itemNovo, manufacturer: "Aruba", tax_percent: 30, taxes: { icms: 20 } }],
      }),
    );
    expect(r.status).toBe(201);
    expect((r.corpo as { fields_updated?: string[] }).fields_updated).toEqual(
      expect.arrayContaining(["delivery_days", "tax_included", "exclusions", "item_details"]),
    );
    const item = await linhaDoItem(op);
    expect(item.manufacturer).toBe("Aruba");
    expect(Number(item.tax_percent)).toBe(30);
    expect(item.taxes).toEqual({ icms: 20 });
    const origem = await origemDa(op);
    expect(origem.delivery_days).toBe(60);
    expect(origem.tax_included).toBe(false);
    expect(origem.exclusions).toBe("Cabeamento e infraestrutura civil.");

    // reentrega com os MESMOS bytes lógicos: nada mudou, nada reportado
    const igual = await inbound.registrarProposta(
      par,
      "dem-ent2-c",
      chave(),
      proposta({
        ...raiz,
        presales_proposal_id: base.presales_proposal_id,
        delivery_days: 60,
        tax_included: false,
        exclusions: "Cabeamento e infraestrutura civil.",
        items: [{ ...itemNovo, manufacturer: "Aruba", tax_percent: 30, taxes: { icms: 20 } }],
      }),
    );
    expect(igual.status).toBe(201);
    expect((igual.corpo as { fields_updated?: string[] }).fields_updated).toBeUndefined();
  });

  it("(c2) valor do IPI: gravado e devolvido; a reentrega completa a proposta antiga; texto é 422", async () => {
    const op = await oportunidadeComDemanda("dem-ent2-ipi");
    const base = proposta(raiz);
    await inbound.registrarProposta(par, "dem-ent2-ipi", chave(), base);
    expect((await linhaDoItem(op)).taxes).not.toHaveProperty("ipi_value");

    const comValor = (ipi_value: unknown) =>
      proposta({
        ...raiz,
        presales_proposal_id: base.presales_proposal_id,
        items: [{ ...itemNovo, taxes: { ipi: 6.5, ipi_value: 320.99 } }].map((i) => ({
          ...i,
          taxes: { ...i.taxes, ipi_value },
        })),
      });
    const r = await inbound.registrarProposta(par, "dem-ent2-ipi", chave(), comValor(320.99));
    expect((r.corpo as { fields_updated?: string[] }).fields_updated).toContain("item_details");
    expect((await linhaDoItem(op)).taxes).toEqual({ ipi: 6.5, ipi_value: 320.99 });
    const bom = await produtos.approvedBom(tenantOf(org, dono), dono.email, op);
    const p = bom.proposal as unknown as { items: Array<Record<string, unknown>> };
    expect(p.items[0]).toMatchObject({ taxes: { ipi: 6.5, ipi_value: 320.99 } });

    for (const errado of ["320,99", -1]) {
      const recusa = await inbound.registrarProposta(
        par,
        "dem-ent2-ipi",
        chave(),
        comValor(errado),
      );
      expect(recusa.status).toBe(422);
    }
    expect((await linhaDoItem(op)).taxes).toEqual({ ipi: 6.5, ipi_value: 320.99 });
  });

  it("(d) tipo errado: 422 com mensagem clara, e nada é gravado", async () => {
    const op = await oportunidadeComDemanda("dem-ent2-d");
    const r = await inbound.registrarProposta(
      par,
      "dem-ent2-d",
      chave(),
      proposta({
        tax_included: "sim",
        delivery_days: 4.5,
        bom_source: "planilha",
        exclusions: 7,
        items: [{ ...itemNovo, confidence: 1.5, tax_percent: "27", part_number: 12, taxes: [] }],
      }),
    );
    expect(r.status).toBe(422);
    const detalhes = (r.corpo as { details?: string[] }).details ?? [];
    for (const trecho of [
      "tax_included deve ser verdadeiro ou falso",
      "delivery_days deve ser inteiro",
      "bom_source deve ser um de: pricing_sheet, manual_table",
      "exclusions deve ser texto",
      "items[0].confidence deve estar entre 0 e 1",
      "items[0].tax_percent deve ser número",
      "items[0].part_number deve ser texto",
      "items[0].taxes deve ser objeto",
    ]) {
      expect(detalhes).toContain(trecho);
    }
    const n = await db()
      .selectFrom("proposals")
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .where("opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    expect(Number(n.n)).toBe(0);
  });

  it("(e) margem, custo e markup, se vierem, são ignorados e não gravados", async () => {
    const op = await oportunidadeComDemanda("dem-ent2-e");
    const r = await inbound.registrarProposta(
      par,
      "dem-ent2-e",
      chave(),
      proposta({
        margin: 0.3,
        cost: 700,
        markup: 1.4,
        items: [
          {
            ...itemNovo,
            margin: 0.3,
            cost: 700,
            unit_cost: 350,
            markup: 1.4,
            taxes: { ...itemNovo.taxes, margin: 9, cost: 9 },
          },
        ],
      }),
    );
    expect(r.status).toBe(201);
    const item = await linhaDoItem(op);
    const chaves = Object.keys(item).join(",");
    expect(chaves).not.toMatch(/margin|cost|markup/u);
    expect(item.taxes).toEqual({ icms: 18, ipi: 5, pis_cofins: 9.25, iss: 0, st: false });
    const bom = await produtos.approvedBom(tenantOf(org, dono), dono.email, op);
    expect(JSON.stringify(bom)).not.toMatch(/margin|"cost"|markup|unit_cost/u);
  });
});
