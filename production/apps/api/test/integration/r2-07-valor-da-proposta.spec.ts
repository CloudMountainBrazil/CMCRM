import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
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
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * R2-07 (D21): o total comercial da proposta liberada e a moeda vão para a oportunidade, com
 * trilha. O CMPCP aqui é SUBSTITUTO: o envelope é montado no teste, no formato que o ramo
 * `junta-3012` do CMPCP emite (`server/utils/crmProposal.ts`), e entregue direto ao serviço.
 */
const par = {} as VerifiedPair;

describe("R2-07 — valor, moeda e imposto da proposta liberada", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let service: PresalesInboundService;
  let trilha: ValueTrailService;
  let n = 0;

  beforeAll(async () => {
    org = await createSyntheticOrg("r2-07");
    admin = await createSyntheticUser(org, "admin@r207.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa R2-07");
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
      ],
    }).compile();
    service = ref.get(PresalesInboundService);
    trilha = new ValueTrailService((service as unknown as { db: never }).db);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function cenario(): Promise<{ opp: string; ref: string }> {
    n += 1;
    const opp = await createSyntheticOpportunity(org, companyId, stage, `R2-07 ${n}`);
    const ref = `dem-r207-${n}`;
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: companyId,
        demand_ref: ref,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: admin.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    return { opp, ref };
  }

  async function entregar(ref: string, extra: Record<string, unknown>, chave = `k-${ref}-${++n}`) {
    const r = await service.registrarProposta(par, ref, chave, {
      presales_proposal_id: `prop-${ref}`,
      version: 1,
      status: "sent",
      proposal_type: "commercial",
      total_value: 1000,
      currency: "BRL",
      items: [],
      ...extra,
    });
    expect(r.status).toBe(201);
    return r.corpo as Record<string, unknown>;
  }

  const oportunidade = (id: string) =>
    getMigratorDb()
      .selectFrom("opportunities")
      .select(["value", "currency", "latest_proposal_summary"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

  const linhas = (id: string) => trilha.listarDaOportunidade({ organizationId: org.id }, id);

  for (const [rotulo, envio, esperado] of [
    ["incluído", { tax_included: true }, "incluido"],
    ["não incluído", { tax_included: false }, "nao_incluido"],
    ["não informado", {}, "nao_informado"],
  ] as const) {
    it(`imposto ${rotulo}: grava o total como veio e a trilha diz qual dos três é`, async () => {
      const c = await cenario();
      await entregar(c.ref, envio);
      expect(Number((await oportunidade(c.opp)).value)).toBe(1000);
      const [linha] = await linhas(c.opp);
      expect(linha?.taxStatus).toBe(esperado);
    });
  }

  it("mesmo número em outra moeda muda a moeda e deixa trilha", async () => {
    const c = await cenario();
    await entregar(c.ref, {});
    await entregar(c.ref, { version: 2, currency: "USD" });
    const o = await oportunidade(c.opp);
    expect(o.currency).toBe("USD");
    const atual = await linhas(c.opp);
    expect(atual).toHaveLength(2);
    expect(atual[0]).toMatchObject({ currency: "USD", previousCurrency: "BRL" });
  });

  it("repetir a entrega não duplica a trilha nem soma imposto", async () => {
    const c = await cenario();
    await entregar(c.ref, { tax_included: false }, "k-repetida");
    await entregar(c.ref, { tax_included: false }, "k-repetida");
    await entregar(c.ref, { tax_included: false });
    expect(Number((await oportunidade(c.opp)).value)).toBe(1000);
    expect(await linhas(c.opp)).toHaveLength(1);
  });

  it("proposta só técnica não muda valor, moeda nem anuncia zero", async () => {
    const c = await cenario();
    await entregar(c.ref, {});
    await entregar(c.ref, {
      version: 2,
      proposal_type: "technical",
      total_value: 0,
      currency: "USD",
    });
    const o = await oportunidade(c.opp);
    expect(Number(o.value)).toBe(1000);
    expect(o.currency).toBe("BRL");
    expect(o.latest_proposal_summary).toContain("somente técnica");
    expect(o.latest_proposal_summary).not.toContain("0,00");
    expect(await linhas(c.opp)).toHaveLength(1);
  });

  it("aprovação interna não move o valor; a liberação move", async () => {
    const c = await cenario();
    await entregar(c.ref, { status: "approved" });
    let o = await oportunidade(c.opp);
    expect(Number(o.value)).not.toBe(1000);
    expect(o.latest_proposal_summary).toContain("Proposta v1");
    expect(await linhas(c.opp)).toHaveLength(0);
    await entregar(c.ref, { status: "sent" });
    o = await oportunidade(c.opp);
    expect(Number(o.value)).toBe(1000);
    expect(await linhas(c.opp)).toHaveLength(1);
  });

  it("comercial sem item e total 0 é sem preço: preserva o valor", async () => {
    const c = await cenario();
    await entregar(c.ref, {});
    await entregar(c.ref, { version: 2, total_value: 0 });
    await entregar(c.ref, { version: 3, total_value: undefined, currency: "USD" });
    const o = await oportunidade(c.opp);
    expect(Number(o.value)).toBe(1000);
    expect(o.currency).toBe("BRL");
    expect(o.latest_proposal_summary).toContain("sem preço");
    expect(o.latest_proposal_summary).not.toContain("0,00");
    expect(await linhas(c.opp)).toHaveLength(1);
  });

  it("zero dito por proposta comercial com item é zero", async () => {
    const c = await cenario();
    await entregar(c.ref, {});
    await entregar(c.ref, {
      version: 2,
      total_value: 0,
      items: [{ description: "Cortesia", quantity: 1, unit_price: 0, line_total: 0 }],
    });
    expect(Number((await oportunidade(c.opp)).value)).toBe(0);
  });

  it("total ausente em comercial com item é recusado", async () => {
    const c = await cenario();
    const r = await service.registrarProposta(par, c.ref, `k-sem-total-${c.ref}`, {
      presales_proposal_id: `prop-${c.ref}`,
      version: 1,
      status: "sent",
      proposal_type: "commercial",
      items: [{ description: "Item", quantity: 1, unit_price: 10, line_total: 10 }],
    });
    expect(r.status).toBe(422);
  });

  it("custo e margem enviados por engano não são gravados em lugar nenhum", async () => {
    const c = await cenario();
    await entregar(c.ref, {
      margin_percent: 87.77,
      cost_total: 631.19,
      items: [
        {
          description: "Item",
          quantity: 1,
          unit_price: 1000,
          line_total: 1000,
          unit_cost: 631.19,
          margin_percent: 87.77,
        },
      ],
    });
    const db = getMigratorDb();
    const tudo = JSON.stringify([
      await db.selectFrom("proposals").selectAll().where("opportunity_id", "=", c.opp).execute(),
      await db
        .selectFrom("proposal_items")
        .selectAll()
        .where("organization_id", "=", org.id)
        .execute(),
      await db
        .selectFrom("presales_proposal_provenance")
        .selectAll()
        .where("organization_id", "=", org.id)
        .execute(),
      await linhas(c.opp),
    ]);
    expect(tudo).not.toContain("631.19");
    expect(tudo).not.toContain("87.77");
  });

  it("líquido, CBS e IBS são gravados quando chegam; reentrega completa o que faltava", async () => {
    const c = await cenario();
    const ler = () =>
      getMigratorDb()
        .selectFrom("proposals")
        .select(["net_total_value", "cbs_value", "ibs_value"])
        .where("opportunity_id", "=", c.opp)
        .executeTakeFirstOrThrow();
    await entregar(c.ref, {});
    expect(await ler()).toEqual({ net_total_value: null, cbs_value: null, ibs_value: null });
    await entregar(c.ref, { net_total_value: 900, taxes: { cbs: 88, ibs: 12 } });
    expect(await ler()).toEqual({
      net_total_value: "900.00",
      cbs_value: "88.00",
      ibs_value: "12.00",
    });
    expect(Number((await oportunidade(c.opp)).value)).toBe(1000);
  });
});
