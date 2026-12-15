import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesModule } from "../../src/modules/presales/presales.module.js";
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
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CRM-Q3 (a), decisão do dono (15/12/2026) — "amarrar ao par". A demanda guarda o `pair_id` e a
 * elegibilidade de organização e o `demand_ref` passam a filtrar por ele; demanda ANTIGA (sem
 * par) continua lida por qualquer par, como antes (leitura legada).
 */
const parA = { pairId: "pair-A" } as VerifiedPair;
const parB = { pairId: "pair-B" } as VerifiedPair;

describe("CRM-Q3 (a): a demanda pertence ao par que a carregou", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let orgLegada: SyntheticOrg;
  let service: PresalesInboundService;

  async function semearDemanda(org: SyntheticOrg, ref: string, pairId: string | null) {
    const stage = await createSyntheticPipelineStage(org);
    const empresa = await createSyntheticCompany(org, `Empresa ${ref}`);
    const opp = await createSyntheticOpportunity(org, empresa, stage, `Opp ${ref}`);
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: empresa,
        demand_ref: ref,
        pair_id: pairId,
        sequence: 1,
        idempotency_key: `idem-${ref}`,
        sent_by_user_id: null,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: ref } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
  }

  beforeAll(async () => {
    orgA = await createSyntheticOrg("q3-par-a");
    orgB = await createSyntheticOrg("q3-par-b");
    orgLegada = await createSyntheticOrg("q3-par-legada");
    for (const o of [orgA, orgB, orgLegada])
      await createSyntheticUser(o, `admin@${o.id}.test`, "org_admin");
    await semearDemanda(orgA, "q3-ref-a", "pair-A");
    await semearDemanda(orgB, "q3-ref-b", "pair-B");
    await semearDemanda(orgLegada, "q3-ref-legada", null);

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
    for (const o of [orgA, orgB, orgLegada]) await deleteSyntheticOrg(o.id);
    await closeTestDbConnections();
  });

  it("a elegibilidade de organização só lista as do par (e as legadas, sem par)", async () => {
    const idsA = (await service.organizacoesElegiveis(parA)).map((o) => o.id);
    expect(idsA).toContain(orgA.id);
    expect(idsA).not.toContain(orgB.id);
    // Demanda antiga, sem par: lida como hoje, por qualquer par.
    expect(idsA).toContain(orgLegada.id);

    const idsB = (await service.organizacoesElegiveis(parB)).map((o) => o.id);
    expect(idsB).toContain(orgB.id);
    expect(idsB).not.toContain(orgA.id);
  });

  it("organização declarada de outro par responde 403, igual a inexistente", async () => {
    const r = await service.criarOportunidade(parB, orgA.id, "idem-q3-org-outra-1", {});
    expect(r.status).toBe(403);
    expect((r.corpo as { error: string }).error).toBe("organization_not_enabled");
  });

  it("o demand_ref de outro par é 404; o do próprio par e o legado resolvem", async () => {
    const corpo = {};
    const chave = "idem-q3-evento-0001";
    const dePar = async (par: VerifiedPair, ref: string) =>
      service.registrarEvento(par, ref, chave, corpo);
    const outro = await dePar(parB, "q3-ref-a");
    expect(outro.status).toBe(404);
    expect((outro.corpo as { error: string }).error).toBe("demand_not_found");

    const proprio = await dePar(parA, "q3-ref-a");
    expect(proprio.status).not.toBe(404);
    const legado = await dePar(parB, "q3-ref-legada");
    expect(legado.status).not.toBe(404);
  });

  it("a demanda espelho criada pelo pré-vendas grava o pair_id do par", async () => {
    const empresa = await createSyntheticCompany(orgA, "Empresa espelho Q3");
    const chave = "idem-q3-espelho-0001";
    const r = await service.criarOportunidade(parA, orgA.id, chave, {
      crm_company_id: empresa,
      name: "Projeto espelho Q3",
      presales_project_id: "proj-q3-espelho",
    });
    expect(r.status).toBe(201);
    const ref = (r.corpo as { demand_ref: string }).demand_ref;
    const linha = await getMigratorDb()
      .selectFrom("presales_demands")
      .select("pair_id")
      .where("demand_ref", "=", ref)
      .executeTakeFirstOrThrow();
    expect(linha.pair_id).toBe("pair-A");
  });
});
