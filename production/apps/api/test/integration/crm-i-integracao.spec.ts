import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { ConflictException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import { PresalesService } from "../../src/modules/presales/presales.service.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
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
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-I (07/12/2026) — ACH-E-01, ACH-E-05 e ACH-E-06 do lado do CMCRM.
 * Chama os serviços direto, como `presales-inbound-catalogo-eventos.spec.ts`.
 */
const par = {} as VerifiedPair;
let contador = 0;
const chave = () => `idem-crmi-${Date.now()}-${++contador}-abcdef`;
const ev = (event: string, extra: Record<string, unknown> = {}) => ({
  event,
  occurred_at: new Date().toISOString(),
  ...extra,
});

describe("CRM-I — integração com o PreSales", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let opportunityId: string;
  let companyId: string;
  let inbound: PresalesInboundService;
  let presales: PresalesService;
  let sequencia = 0;

  async function novaDemanda(
    extra: Record<string, unknown> = {},
  ): Promise<{ ref: string; id: string }> {
    const ref = `demanda-crmi-${Date.now()}-${++sequencia}`;
    const linha = await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: companyId,
        demand_ref: ref,
        sequence: sequencia,
        idempotency_key: `idem-demanda-${ref}`,
        sent_by_user_id: user.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "Oportunidade CRM-I" } }),
        sheet: JSON.stringify({}),
        ...extra,
      } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    return { ref, id: linha.id };
  }

  const titulos = async (ref: string) =>
    (
      await getMigratorDb()
        .selectFrom("notifications as n")
        .innerJoin("presales_demands as d", "d.id", "n.source_id")
        .select(["n.title"])
        .orderBy("n.created_at", "asc")
        .where("d.demand_ref", "=", ref)
        .where("n.kind", "=", "presales_demand")
        .execute()
    ).map((n) => n.title);

  const proposta = (version: number, status = "draft") => ({
    presales_proposal_id: `prop_crmi_${version}_${status}`,
    version,
    status,
    proposal_type: "commercial",
    total_value: 1000 * version,
    currency: "BRL",
    items: [],
  });

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-i");
    user = await createSyntheticUser(org, "vendedor@crm-i.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa CRM-I");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade CRM-I");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
      ],
    }).compile();
    inbound = moduleRef.get(PresalesInboundService);
    presales = moduleRef.get(PresalesService, { strict: false });
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it.each(["returned", "completed"])(
    "ACH-E-05: cancelar demanda %s responde 409 demand_closed e não grava pedido",
    async (remoteStatus) => {
      const { ref, id } = await novaDemanda({
        delivery_status: "entregue",
        remote_status: remoteStatus,
      });
      const erro = await presales
        .pedirCancelamento(tenantOf(org, user), user.email, id, "justificativa com mais de dez")
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(erro).toBeInstanceOf(ConflictException);
      expect((erro as ConflictException).getStatus()).toBe(409);
      expect((erro as ConflictException).getResponse()).toMatchObject({ error: "demand_closed" });
      const pedidos = await getMigratorDb()
        .selectFrom("presales_demand_cancellations")
        .select("id")
        .where("demand_id", "=", id)
        .execute();
      expect(pedidos).toHaveLength(0);
      expect(ref).toBeTruthy();
    },
  );

  it("ACH-E-01: requirements_review_reopened com origin unmarked é 202 e fica gravado", async () => {
    const { ref } = await novaDemanda();
    const r = await inbound.registrarEvento(
      par,
      ref,
      chave(),
      ev("requirements_review_reopened", {
        details: { origin: "unmarked", conformity_pct: 80, review_points: 3 },
      }),
    );
    expect(r.status).toBe(202);
    const gravados = await getMigratorDb()
      .selectFrom("presales_demand_events as e")
      .innerJoin("presales_demands as d", "d.id", "e.demand_id")
      .select(["e.event", "e.details"])
      .where("d.demand_ref", "=", ref)
      .execute();
    expect(gravados).toHaveLength(1);
    expect(gravados[0].event).toBe("requirements_review_reopened");
    expect(gravados[0].details).toMatchObject({ origin: "unmarked" });
    const invalida = await inbound.registrarEvento(
      par,
      ref,
      chave(),
      ev("requirements_review_reopened", { details: { origin: "qualquer" } }),
    );
    expect(invalida.status).toBe(422);
  });

  it("ACH-E-06: a proposta que chega avisa UMA vez por demanda e versão, com título próprio", async () => {
    const { ref } = await novaDemanda();
    const r1 = await inbound.registrarProposta(par, ref, chave(), proposta(1, "draft"));
    expect(r1.status).toBe(201);
    expect(await titulos(ref)).toEqual(["Chegou a versão 1 da proposta de Oportunidade CRM-I"]);
    // mesma proposta, mesmo corpo, outra chave: não cria versão nem aviso novos
    await inbound.registrarProposta(par, ref, chave(), proposta(1, "draft"));
    expect((await titulos(ref)).filter((t) => t.includes("versão 1"))).toHaveLength(1);
    // versão nova: um aviso novo, e nenhum "está pronta"
    await inbound.registrarProposta(par, ref, chave(), proposta(2, "draft"));
    const depois = await titulos(ref);
    expect(depois).toEqual([
      "Chegou a versão 1 da proposta de Oportunidade CRM-I",
      "Chegou a versão 2 da proposta de Oportunidade CRM-I",
    ]);
    expect(depois.some((t) => t.includes("está pronta"))).toBe(false);
  });

  it("ACH-E-06: o 'pronta' vem só do evento proposal_ready, uma vez", async () => {
    const { ref } = await novaDemanda();
    await inbound.registrarProposta(par, ref, chave(), proposta(1, "approved"));
    await inbound.registrarEvento(par, ref, chave(), ev("proposal_ready"));
    const t = await titulos(ref);
    expect(t.filter((x) => x.includes("está pronta"))).toEqual([
      "A proposta de Oportunidade CRM-I está pronta",
    ]);
    expect(t).toHaveLength(2);
  });
});
