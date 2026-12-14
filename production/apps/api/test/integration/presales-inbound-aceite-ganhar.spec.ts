import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
import {
  PresalesInboundService,
  rotaDoAvisoDoMarco,
} from "../../src/modules/presales-inbound/presales-inbound.service.js";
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
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";
import { detailsMinimo } from "../helpers/presales-catalogo.js";

/**
 * CMPCP item 3 (decisão do dono, 12/12/2026): o aceite do cliente (`proposal_accepted`) avisa o
 * vendedor com a rota `?ganhar=1`, que abre o diálogo de ganho. NADA de ganho automático: a
 * oportunidade continua `aberta` depois do evento.
 */
const par = {} as VerifiedPair;

describe("CMPCP item 3 — aviso de aceite pede o ganho, sem ganhar sozinho", () => {
  let org: SyntheticOrg;
  let user: SyntheticUser;
  let opportunityId: string;
  let service: PresalesInboundService;
  let sequencia = 0;

  async function novaDemanda(): Promise<string> {
    const ref = `demanda-i3-${Date.now()}-${++sequencia}`;
    const db = getMigratorDb();
    const opp = await db
      .selectFrom("opportunities")
      .select("company_id")
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    await db
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opportunityId,
        company_id: opp.company_id!,
        demand_ref: ref,
        sequence: sequencia,
        idempotency_key: `idem-demanda-${ref}`,
        sent_by_user_id: user.id,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "Oportunidade I3" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    return ref;
  }

  const rotas = async (ref: string) =>
    (
      await getMigratorDb()
        .selectFrom("notifications as n")
        .innerJoin("presales_demands as d", "d.id", "n.source_id")
        .select(["n.route"])
        .where("d.demand_ref", "=", ref)
        .where("n.kind", "=", "presales_demand")
        .execute()
    ).map((n) => n.route);

  beforeAll(async () => {
    org = await createSyntheticOrg("cmpcp-item3");
    user = await createSyntheticUser(org, "vendedor@cmpcp-item3.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa Item3");
    opportunityId = await createSyntheticOpportunity(org, companyId, stage, "Oportunidade I3");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
        PresalesModule,
      ],
    }).compile();
    service = moduleRef.get(PresalesInboundService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("proposal_accepted grava o aviso com ?ganhar=1 e a oportunidade segue aberta", async () => {
    const ref = await novaDemanda();
    const r = await service.registrarEvento(par, ref, `idem-i3-a-${Date.now()}-abcdef`, {
      event: "proposal_accepted",
      occurred_at: new Date().toISOString(),
      details: detailsMinimo("proposal_accepted"),
    } as never);
    expect(r.status).toBe(202);
    expect(await rotas(ref)).toEqual([`/app/opportunities/${opportunityId}?ganhar=1`]);
    const opp = await getMigratorDb()
      .selectFrom("opportunities")
      .select("status")
      .where("id", "=", opportunityId)
      .executeTakeFirstOrThrow();
    expect(opp.status).toBe("aberta");
  });

  it("outro marco (proposal_declined) NÃO pede ganho", async () => {
    const ref = await novaDemanda();
    await service.registrarEvento(par, ref, `idem-i3-b-${Date.now()}-abcdef`, {
      event: "proposal_declined",
      occurred_at: new Date().toISOString(),
      details: detailsMinimo("proposal_declined"),
    } as never);
    expect(await rotas(ref)).toEqual([`/app/opportunities/${opportunityId}`]);
  });

  it("rotaDoAvisoDoMarco: só o aceite leva ?ganhar=1", () => {
    expect(rotaDoAvisoDoMarco("proposal_accepted", "o1")).toBe("/app/opportunities/o1?ganhar=1");
    expect(rotaDoAvisoDoMarco("poc_accepted", "o1")).toBe("/app/opportunities/o1");
  });
});
