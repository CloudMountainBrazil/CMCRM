import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AnalyticsModule } from "../../src/modules/analytics/analytics.module.js";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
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
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-FINAL4 (reteste HML66b: proposta v3 em USD aprovada nas duas etapas).
 * D1: o resumo da oportunidade (gaveta) tem de trazer o MESMO estado calculado da aba Propostas.
 * D2: sem câmbio no produto, nenhum total soma moedas diferentes.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-fin4-${Date.now()}-${++contador}-abcdef`;

describe("CRM-FINAL4 — estado vivo na gaveta e totais por moeda", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let inbound: PresalesInboundService;
  let oportunidades: OpportunitiesService;
  let analytics: AnalyticsService;
  let opComProposta: string;
  const db = () => getMigratorDb();

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-final4");
    const stage = await createSyntheticPipelineStage(org);
    admin = await createSyntheticUser(org, "admin@final4.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa FINAL4");
    opComProposta = await createSyntheticOpportunity(org, companyId, stage, "Opp com proposta");
    const opBrl = await createSyntheticOpportunity(org, companyId, stage, "Opp BRL");
    const opUsd = await createSyntheticOpportunity(org, companyId, stage, "Opp USD");
    await db()
      .updateTable("opportunities")
      .set({ value: "50000", currency: "BRL" })
      .where("id", "=", opBrl)
      .execute();
    await db()
      .updateTable("opportunities")
      .set({ value: "1800", currency: "USD" })
      .where("id", "=", opUsd)
      .execute();
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opComProposta,
        company_id: companyId,
        demand_ref: "dem-fin4",
        sequence: 1,
        idempotency_key: "idem-dem-fin4",
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "Opp com proposta" } }),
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
        ProposalsModule,
        AnalyticsModule,
      ],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
    oportunidades = moduleRef.get(OpportunitiesService, { strict: false });
    analytics = moduleRef.get(AnalyticsService, { strict: false });
  }, 60000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("D1: v3 em USD aprovada nas 2 etapas — a lista de oportunidades traz 'approved' (o resumo gravado diz Rascunho)", async () => {
    await inbound.registrarProposta(par, "dem-fin4", chave(), {
      presales_proposal_id: "prop_v3",
      version: 3,
      status: "draft",
      proposal_type: "commercial",
      total_value: 1800,
      currency: "USD",
      items: [],
    } as never);
    const ev = (event: string) =>
      inbound.registrarEvento(par, "dem-fin4", chave(), {
        event,
        occurred_at: new Date().toISOString(),
        details: { proposal_version: 3, approval_stages: 2 },
      } as never);
    await ev("proposal_submitted");
    await ev("proposal_ready");

    const lista = await oportunidades.list(tenantOf(org, admin), admin.email);
    const opp = lista.find((o) => o.id === opComProposta);
    expect(opp?.latestProposalSummary).toMatch(/^Proposta v3 • Rascunho/u); // texto gravado: só o envelope
    expect(opp?.latestProposalPresalesEstado).toBe("approved"); // o estado vivo, igual à aba Propostas
  });

  it("D2: uma oportunidade em BRL e outra em USD — total por moeda, o numérico só em BRL", async () => {
    const visao = await analytics.pipelineOverview(tenantOf(org, admin), admin.email);
    const linhas = await db()
      .selectFrom("opportunities")
      .select(["value", "currency"])
      .where("organization_id", "=", org.id)
      .where("status", "=", "aberta")
      .execute();
    const porMoeda: Record<string, number> = {};
    for (const l of linhas) porMoeda[l.currency] = (porMoeda[l.currency] ?? 0) + Number(l.value);
    const todas = Object.values(porMoeda).reduce((a, b) => a + b, 0);

    expect(Object.keys(porMoeda).sort()).toEqual(["BRL", "USD"]);
    expect(visao.openPipelineValueByCurrency).toEqual(porMoeda);
    // o numérico é só BRL: nunca a soma das duas moedas como se fosse uma
    expect(visao.openPipelineValue).toBe(porMoeda.BRL);
    expect(visao.openPipelineValue).not.toBe(todas);
  });
});
