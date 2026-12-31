import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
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
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Prova pela tela de 30/12, defeito 1: o vendedor gravava 999.999 por cima da proposta liberada de
 * 250.000. O CMPCP é substituto, como em `r2-07-valor-da-proposta.spec.ts`.
 */
const par = {} as VerifiedPair;

describe("valor da oportunidade só pela proposta liberada", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let stage: SyntheticPipelineStage;
  let companyId: string;
  let service: PresalesInboundService;
  let trilha: ValueTrailService;
  let oportunidades: OpportunitiesService;
  let n = 0;

  beforeAll(async () => {
    org = await createSyntheticOrg("trava-valor");
    admin = await createSyntheticUser(org, "admin@trava.test", "org_admin");
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa Trava");
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        OpportunitiesModule,
      ],
    }).compile();
    service = ref.get(PresalesInboundService);
    oportunidades = ref.get(OpportunitiesService);
    trilha = new ValueTrailService((service as unknown as { db: never }).db);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function cenario(): Promise<{ opp: string; ref: string }> {
    n += 1;
    const opp = await createSyntheticOpportunity(org, companyId, stage, `Trava ${n}`);
    const ref = `dem-trava-${n}`;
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

  const editar = (id: string, dto: Record<string, unknown>) =>
    oportunidades.update(tenantOf(org, admin), admin.email, id, dto as never);

  it("sem proposta liberada, a estimativa digitada continua valendo", async () => {
    const c = await cenario();
    await editar(c.opp, { value: 500 });
    await entregar(c.ref, { status: "approved" });
    await editar(c.opp, { value: 700 });
    expect(Number((await oportunidade(c.opp)).value)).toBe(700);
  });

  it("com proposta liberada, a edição não grava outro valor nem outra moeda", async () => {
    const c = await cenario();
    await entregar(c.ref, { total_value: 250_000 });
    for (const dto of [
      { value: 999_999 },
      { currency: "USD" },
      { value: 250_000, currency: "USD" },
    ]) {
      await expect(editar(c.opp, dto)).rejects.toMatchObject({
        status: 409,
        response: { code: "VALUE_LOCKED_BY_PROPOSAL" },
      });
    }
    const o = await oportunidade(c.opp);
    expect([Number(o.value), o.currency]).toEqual([250_000, "BRL"]);
    expect(await linhas(c.opp)).toHaveLength(1);
    // O formulário reenvia o mesmo valor junto de outra edição: continua salvando.
    const salva = await editar(c.opp, { name: "Trava renomeada", value: 250_000 });
    expect(salva).toMatchObject({ name: "Trava renomeada", valueProposalVersion: 1 });
  });

  it("nenhuma outra origem passa pela trilha (lote, IA, precificação)", async () => {
    const c = await cenario();
    await entregar(c.ref, {});
    for (const origem of ["vendedor", "ia", "pricing"] as const) {
      await expect(
        trilha.registrar(
          { organizationId: org.id },
          { opportunityId: c.opp, novoValor: 1, origem },
        ),
      ).rejects.toMatchObject({ status: 409 });
    }
    expect(Number((await oportunidade(c.opp)).value)).toBe(1000);
  });

  it("proposta liberada substituída: vale a nova, e a trava segue com ela", async () => {
    const c = await cenario();
    await entregar(c.ref, {});
    await entregar(c.ref, { version: 2, total_value: 1800 });
    expect(Number((await oportunidade(c.opp)).value)).toBe(1800);
    await expect(editar(c.opp, { value: 1000 })).rejects.toMatchObject({ status: 409 });
    expect(await editar(c.opp, {})).toMatchObject({ valueProposalVersion: 2 });
  });
});
