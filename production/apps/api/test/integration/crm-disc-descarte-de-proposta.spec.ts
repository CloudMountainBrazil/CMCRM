import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunityProductsModule } from "../../src/modules/opportunity-products/opportunity-products.module.js";
import { OpportunityProductsService } from "../../src/modules/opportunity-products/opportunity-products.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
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
 * CRM-DISC (07/12/2026) — `proposal_discarded`: o PreSales descarta um rascunho que já entregou.
 * O CRM marca (não apaga), tira a versão do vigente (BOM, resumo, valor), mantém trilha e
 * auditoria, não acende o sino, aceita e ignora versão inexistente/repetida (2xx) e recusa com
 * 409 a versão já enviada.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-disc-${Date.now()}-${++contador}-abcdef`;

describe("CRM-DISC — descarte de proposta vindo do Pre-Sales", () => {
  let org: SyntheticOrg;
  let stage: SyntheticPipelineStage;
  let dono: SyntheticUser;
  let companyId: string;
  let inbound: PresalesInboundService;
  let trilhaDeValor: ValueTrailService;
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

  const proposta = (id: string, version: number, status: string, total: number) => ({
    presales_proposal_id: id,
    version,
    status,
    proposal_type: "commercial",
    total_value: total,
    currency: "BRL",
    items: [
      {
        code: `SW-${version}`,
        description: `Switch v${version}`,
        quantity: 1,
        unit_price: total,
        discount_percent: 0,
        line_total: total,
      },
    ],
  });

  const descarte = (id: string, version: number) => ({
    event: "proposal_discarded",
    occurred_at: new Date().toISOString(),
    is_milestone: false,
    details: { presales_proposal_id: id, version },
  });

  const entregar = async (
    ref: string,
    id: string,
    version: number,
    status: string,
    total: number,
  ) => inbound.registrarProposta(par, ref, chave(), proposta(id, version, status, total));

  /**
   * R2-07: `approved` não move mais o valor. O que o descarte ainda precisa desfazer é o que a regra
   * ANTERIOR gravou em aprovação interna; aqui essa linha antiga é escrita à mão, como ela ficou.
   */
  const entregarComValorAntigo = async (
    ref: string,
    id: string,
    version: number,
    status: string,
    total: number,
  ) => {
    const r = await entregar(ref, id, version, status, total);
    const proposalId = (r.corpo as { crm_proposal_id: string }).crm_proposal_id;
    const { opportunity_id: opportunityId } = await db()
      .selectFrom("proposals")
      .select("opportunity_id")
      .where("id", "=", proposalId)
      .executeTakeFirstOrThrow();
    await trilhaDeValor.registrar(
      { organizationId: org.id },
      { opportunityId, novoValor: total, moeda: "BRL", origem: "proposal", proposalId },
    );
    return r;
  };

  const estado = async (op: string) => {
    const o = await db()
      .selectFrom("opportunities")
      .select(["value", "latest_proposal_summary as resumo"])
      .where("id", "=", op)
      .executeTakeFirstOrThrow();
    const propostas = await db()
      .selectFrom("proposals")
      .select(["id", "version", "presales_discarded_at as descartada"])
      .where("opportunity_id", "=", op)
      .orderBy("version")
      .execute();
    const itens = await db()
      .selectFrom("proposal_items")
      .innerJoin("proposals", "proposals.id", "proposal_items.proposal_id")
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .where("proposals.opportunity_id", "=", op)
      .executeTakeFirstOrThrow();
    const trilha = await db()
      .selectFrom("opportunity_value_trail")
      .select(["new_value as novo", "proposal_id as proposta"])
      .where("opportunity_id", "=", op)
      .orderBy("occurred_at")
      .execute();
    const eventos = await db()
      .selectFrom("presales_demand_events")
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .where("event", "=", "proposal_discarded")
      .where("demand_id", "in", (q) =>
        q.selectFrom("presales_demands").select("id").where("opportunity_id", "=", op),
      )
      .executeTakeFirstOrThrow();
    return {
      valor: Number(o.value),
      resumo: o.resumo,
      propostas,
      itens: Number(itens.n),
      trilha: trilha.map((t) => ({ novo: Number(t.novo), proposta: t.proposta })),
      eventosDeDescarte: Number(eventos.n),
    };
  };

  const sinos = async () =>
    Number(
      (
        await db()
          .selectFrom("notifications")
          .select((eb) => eb.fn.countAll<number>().as("n"))
          .where("user_id", "=", dono.id)
          .executeTakeFirstOrThrow()
      ).n,
    );

  const bom = (op: string) =>
    produtos.approvedBom(tenantOf(org, dono), dono.email, op) as Promise<{
      proposal: { id: string; version: number; items: unknown[] } | null;
    }>;

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-disc");
    stage = await createSyntheticPipelineStage(org);
    dono = await createSyntheticUser(org, "dono@disc.test", "member");
    companyId = await createSyntheticCompany(org, "Empresa DISC");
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
    trilhaDeValor = new ValueTrailService((inbound as unknown as { db: never }).db);
    produtos = moduleRef.get(OpportunityProductsService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("(a) descarte de versão entregue: marcada, fora do BOM/resumo/valor, trilha e itens intactos, sem sino", async () => {
    const op = await oportunidadeComDemanda("dem-disc-a");
    expect((await entregarComValorAntigo("dem-disc-a", "prop_a", 1, "approved", 1000)).status).toBe(
      201,
    );
    expect((await entregarComValorAntigo("dem-disc-a", "prop_a", 2, "approved", 1500)).status).toBe(
      201,
    );

    const antes = await estado(op);
    expect(antes.valor).toBe(1500);
    expect(antes.resumo).toContain("v2");
    expect((await bom(op)).proposal?.version).toBe(2);
    const sinosAntes = await sinos();

    const r = await inbound.registrarEvento(par, "dem-disc-a", chave(), descarte("prop_a", 2));
    expect(r.status).toBe(202);
    expect((r.corpo as { discarded?: boolean }).discarded).toBe(true);

    const depois = await estado(op);
    // marcada, nada apagado
    expect(depois.propostas).toHaveLength(2);
    expect(depois.propostas[1].descartada).not.toBeNull();
    expect(depois.propostas[0].descartada).toBeNull();
    expect(depois.itens).toBe(antes.itens);
    // vigente volta à v1: BOM, resumo e valor
    expect((await bom(op)).proposal?.version).toBe(1);
    expect(depois.resumo).toContain("v1");
    expect(depois.resumo).not.toContain("v2");
    expect(depois.valor).toBe(1000);
    // trilha: tudo o que existia continua, e a volta do valor é uma linha NOVA
    expect(depois.trilha.slice(0, antes.trilha.length)).toEqual(antes.trilha);
    expect(depois.trilha).toHaveLength(antes.trilha.length + 1);
    expect(depois.trilha.at(-1)?.novo).toBe(1000);
    expect(depois.eventosDeDescarte).toBe(1);
    // sino: nunca
    expect(await sinos()).toBe(sinosAntes);
  });

  it("(a2) rascunho que nunca decidiu valor: marcado e fora do BOM; valor e trilha não mudam; sem proposta anterior o resumo some", async () => {
    const op = await oportunidadeComDemanda("dem-disc-a2");
    expect((await entregar("dem-disc-a2", "prop_a2", 1, "draft", 800)).status).toBe(201);
    const antes = await estado(op);
    expect((await bom(op)).proposal?.version).toBe(1);

    const r = await inbound.registrarEvento(par, "dem-disc-a2", chave(), descarte("prop_a2", 1));
    expect(r.status).toBe(202);

    const depois = await estado(op);
    expect(depois.propostas[0].descartada).not.toBeNull();
    expect(depois.valor).toBe(antes.valor);
    expect(depois.trilha).toEqual(antes.trilha);
    expect(depois.resumo).toBeNull();
    expect((await bom(op)).proposal).toBeNull();
  });

  it("(a3) descartes simultâneos de v3 e v2: resultado igual ao serial (vigente v1, valor 1000)", async () => {
    const op = await oportunidadeComDemanda("dem-disc-a3");
    for (const [v, t] of [
      [1, 1000],
      [2, 1500],
      [3, 2000],
    ] as const) {
      expect(
        (await entregarComValorAntigo("dem-disc-a3", "prop_a3", v, "approved", t)).status,
      ).toBe(201);
    }
    const rs = await Promise.all([
      inbound.registrarEvento(par, "dem-disc-a3", chave(), descarte("prop_a3", 3)),
      inbound.registrarEvento(par, "dem-disc-a3", chave(), descarte("prop_a3", 2)),
    ]);
    expect(rs.map((r) => r.status)).toEqual([202, 202]);
    const depois = await estado(op);
    expect(depois.propostas.map((p) => p.descartada !== null)).toEqual([false, true, true]);
    expect(depois.resumo).toContain("v1");
    expect(depois.valor).toBe(1000);
  });

  it("(b) versão inexistente e repetição do mesmo descarte: 2xx e sem efeito", async () => {
    const op = await oportunidadeComDemanda("dem-disc-b");
    await entregarComValorAntigo("dem-disc-b", "prop_b", 1, "approved", 900);
    await entregarComValorAntigo("dem-disc-b", "prop_b", 2, "approved", 1200);

    const inexistente = await inbound.registrarEvento(
      par,
      "dem-disc-b",
      chave(),
      descarte("prop_b", 7),
    );
    expect(inexistente.status).toBe(202);
    expect((inexistente.corpo as { discarded?: boolean }).discarded).toBe(false);
    const outraProposta = await inbound.registrarEvento(
      par,
      "dem-disc-b",
      chave(),
      descarte("nao_existe", 1),
    );
    expect(outraProposta.status).toBe(202);
    const intacto = await estado(op);
    expect(intacto.propostas.every((p) => p.descartada === null)).toBe(true);
    expect(intacto.valor).toBe(1200);

    const primeiro = await inbound.registrarEvento(
      par,
      "dem-disc-b",
      chave(),
      descarte("prop_b", 2),
    );
    expect(primeiro.status).toBe(202);
    const aposPrimeiro = await estado(op);
    expect(aposPrimeiro.valor).toBe(900);

    const repetido = await inbound.registrarEvento(
      par,
      "dem-disc-b",
      chave(),
      descarte("prop_b", 2),
    );
    expect(repetido.status).toBe(202);
    expect((repetido.corpo as { discarded?: boolean }).discarded).toBe(false);
    const aposRepetir = await estado(op);
    expect({ ...aposRepetir, eventosDeDescarte: 0 }).toEqual({
      ...aposPrimeiro,
      eventosDeDescarte: 0,
    });
  });

  it("(c) versão já enviada: 409 com mensagem descritiva e nada muda", async () => {
    const op = await oportunidadeComDemanda("dem-disc-c");
    await entregar("dem-disc-c", "prop_c", 1, "sent", 2000);
    const antes = await estado(op);

    const r = await inbound.registrarEvento(par, "dem-disc-c", chave(), descarte("prop_c", 1));
    expect(r.status).toBe(409);
    const corpo = r.corpo as { error: string; message: string };
    expect(corpo.error).toBe("proposal_already_sent");
    expect(corpo.message).toMatch(/já foi enviada/);
    expect(corpo.message).toMatch(/só para rascunho/);
    expect(await estado(op)).toEqual(antes);
  });
});
