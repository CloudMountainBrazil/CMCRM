import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import { ProposalsService } from "../../src/modules/proposals/proposals.service.js";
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
 * CRM-FINAL2 (08/12/2026) — itens 1 e 4: a proposta entregue pelo Pre-Sales mostra a versão DELE
 * (não a ordem no CRM), o valor/moeda do envelope e o estado que os eventos dizem; as etapas de
 * aprovação (a última inclusive) viram uma linha cada, e `proposal_ready` não duplica nem apaga.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-fin2-${Date.now()}-${++contador}-abcdef`;

describe("CRM-FINAL2 — versão, valor, estado e etapas da proposta do Pre-Sales", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let inbound: PresalesInboundService;
  let propostas: ProposalsService;
  let op: string;
  const db = () => getMigratorDb();

  const envelope = (id: string, version: number, extra: Record<string, unknown> = {}) => ({
    presales_proposal_id: id,
    version,
    status: "draft",
    proposal_type: "commercial",
    total_value: 1800,
    currency: "USD",
    items: [],
    ...extra,
  });
  const evento = (event: string, details: Record<string, unknown>) =>
    inbound.registrarEvento(par, "dem-fin2", chave(), {
      event,
      occurred_at: new Date().toISOString(),
      details,
    });

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-final2");
    const stage = await createSyntheticPipelineStage(org);
    admin = await createSyntheticUser(org, "admin@final2.test", "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa FINAL2");
    op = await createSyntheticOpportunity(org, companyId, stage, "Opp FINAL2");
    await db()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: op,
        company_id: companyId,
        demand_ref: "dem-fin2",
        sequence: 1,
        idempotency_key: "idem-dem-fin2",
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "Opp FINAL2" } }),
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
      ],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
    propostas = moduleRef.get(ProposalsService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("1: v2 do Pre-Sales aparece como v2 (não a ordem no CRM), US$ 1.800,00, e o estado vem dos eventos", async () => {
    // três propostas antes: a v2 abaixo é a 4ª da oportunidade no CRM
    for (const id of ["prop_a", "prop_b", "prop_c"]) {
      expect(
        (await inbound.registrarProposta(par, "dem-fin2", chave(), envelope(id, 1))).status,
      ).toBe(201);
    }
    const r = await inbound.registrarProposta(par, "dem-fin2", chave(), envelope("prop_alvo", 2));
    expect(r.status).toBe(201);

    const lista = () => propostas.listByOpportunity(tenantOf(org, admin), admin.email, op);
    const alvo = async () =>
      (await lista()).find((p) => p.presalesVersion === 2 && p.currency === "USD");

    const a = await alvo();
    expect(a?.version).toBe(4); // a ordem no CRM continua existindo...
    expect(a?.presalesVersion).toBe(2); // ...e a tela passa a mostrar esta
    expect(Number(a?.totalValue)).toBe(1800);
    expect(a?.presalesEstado).toBe("draft");
    const resumo = await db()
      .selectFrom("opportunities")
      .select("latest_proposal_summary")
      .where("id", "=", op)
      .executeTakeFirstOrThrow();
    expect(resumo.latest_proposal_summary).toMatch(/^Proposta v2 • Rascunho/u);

    await evento("proposal_submitted", { proposal_version: 2, approval_stages: 2 });
    expect((await alvo())?.presalesEstado).toBe("in_approval");
  });

  it("4: etapa 1, etapa 2 de 2 (a última) e proposal_ready — duas linhas, sem duplicar nem apagar", async () => {
    const lista = await propostas.listByOpportunity(tenantOf(org, admin), admin.email, op);
    const alvo = lista.find((p) => p.presalesVersion === 2 && p.currency === "USD");
    if (!alvo) throw new Error("proposta alvo ausente");
    const etapas = async () =>
      (await propostas.findById(tenantContext(), admin.email, alvo.id)).presales?.approvals ?? [];

    await evento("proposal_step_approved", {
      proposal_version: 2,
      step: 1,
      steps_total: 2,
      approver_name: "Ana Comercial",
      approver_role: "Gerente Comercial",
    });
    await evento("proposal_step_approved", {
      proposal_version: 2,
      step: 2,
      steps_total: 2,
      approver_name: "Beto Diretor",
      approver_role: "Diretor",
    });
    await evento("proposal_ready", { proposal_version: 2, approval_stages: 2 });
    // reenvio da última etapa (retry do outro lado) tampouco duplica
    await evento("proposal_step_approved", {
      proposal_version: 2,
      step: 2,
      steps_total: 2,
      approver_name: "Beto Diretor",
      approver_role: "Diretor",
    });

    const linhas = await etapas();
    expect(linhas.map((e) => [e.step, e.stepsTotal, e.approvedByName, e.approverRole])).toEqual([
      [1, 2, "Ana Comercial", "Gerente Comercial"],
      [2, 2, "Beto Diretor", "Diretor"],
    ]);
    const depois = (await propostas.listByOpportunity(tenantOf(org, admin), admin.email, op)).find(
      (p) => p.id === alvo.id,
    );
    expect(depois?.presalesEstado).toBe("approved");
  });

  function tenantContext() {
    return tenantOf(org, admin);
  }
});
