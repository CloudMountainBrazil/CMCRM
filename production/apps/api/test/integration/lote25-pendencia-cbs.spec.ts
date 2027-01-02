import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { down as volta0308 } from "../../../../packages/db/migrations/0308_cbs_ibs_da_proposta.js";
import { DbModule } from "../../src/db/db.module.js";
import type { VerifiedPair } from "../../src/modules/presales-inbound/pair-key-verifier.service.js";
import { PresalesInboundModule } from "../../src/modules/presales-inbound/presales-inbound.module.js";
import { PresalesInboundService } from "../../src/modules/presales-inbound/presales-inbound.service.js";
import { TodayOverviewService } from "../../src/modules/today/today-overview.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** CMCRM-LOTE25 (Bc e M2): o que não fecha entra, fica como veio e vai às Pendências. */
describe("LOTE25: CBS e IBS que não fecham", () => {
  let org: SyntheticOrg;
  let service: PresalesInboundService;
  let opp: string;
  const email: Record<string, string> = {};

  beforeAll(async () => {
    org = await createSyntheticOrg("lote25-cbs");
    for (const quem of ["admin", "dono", "outro"]) {
      email[quem] = `${quem}@${org.slug}.test`;
      const u = await createSyntheticUser(
        org,
        email[quem]!,
        quem === "admin" ? "org_admin" : "member",
      );
      if (quem !== "admin") await assignProfileBySlug(org, u.id, "executivo-comercial");
      if (quem === "dono") email.donoId = u.id;
    }
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa L25");
    opp = await createSyntheticOpportunity(org, companyId, stage, "Negócio L25");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: email.donoId! })
      .where("id", "=", opp)
      .execute();
    await getMigratorDb()
      .insertInto("presales_demands")
      .values({
        organization_id: org.id,
        opportunity_id: opp,
        company_id: companyId,
        demand_ref: "dem-l25",
        sequence: 1,
        idempotency_key: "idem-dem-l25",
        sent_by_user_id: email.donoId,
        sent_at: new Date().toISOString(),
        envelope: JSON.stringify({ opportunity: { name: "teste" } }),
        sheet: JSON.stringify({}),
      } as never)
      .execute();
    const ref = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        PresalesInboundModule,
      ],
    }).compile();
    service = ref.get(PresalesInboundService);
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  function meuDia(quem: string) {
    const vazio = () => vi.fn().mockResolvedValue([]);
    return new TodayOverviewService(
      getAppDb(),
      { getMetrics: vi.fn().mockResolvedValue({}), getRecommendations: vazio() } as never,
      { get: vi.fn().mockResolvedValue({ hiddenBlocks: [] }) } as never,
      { get: vi.fn().mockResolvedValue({ lines: [] }) } as never,
      { list: vazio() } as never,
      { listMyDay: vi.fn().mockResolvedValue({ overdue: [], dueToday: [] }) } as never,
      { listToday: vazio() } as never,
      { list: vazio() } as never,
      { list: vazio() } as never,
      { list: vazio() } as never,
      { forecast: vazio() } as never,
      { listPendingForToday: vazio() } as never,
    ).getOverview(tenantOf(org), email[quem]!);
  }
  const pendencias = async (quem: string) => (await meuDia(quem)).pending.cmpcpDivergences;

  async function entregar(version: number, taxes: object, ibs_cbs: object, linha: object) {
    const r = await service.registrarProposta(
      {} as VerifiedPair,
      "dem-l25",
      `chave-l25-${version}`,
      {
        presales_proposal_id: "prop-l25",
        version,
        status: "sent",
        proposal_type: "commercial",
        total_value: 1000,
        currency: "BRL",
        taxes,
        ibs_cbs,
        items: [
          { description: "Item", quantity: 1, unit_price: 1000, line_total: 1000, ibs_cbs: linha },
        ],
      },
    );
    return r.status;
  }
  const marca = "soma ao preco";
  const certo = { marca, cbs: 90, ibs: 1, ibs_uf: 0.5, ibs_mun: 0.5 };

  it("soma, repartição e totais diferentes: recebe, guarda como veio e diz nas Pendências", async () => {
    const total = { marca, cbs: 90.01, ibs: 1, ibs_uf: 0.5, ibs_mun: 0.49 };
    expect(await entregar(1, { cbs: 91, ibs: 1 }, total, certo)).toBe(201);
    const p = await getMigratorDb()
      .selectFrom("proposals")
      .select(["ibs_cbs", "cbs_value"])
      .where("opportunity_id", "=", opp)
      .executeTakeFirstOrThrow();
    expect(p.ibs_cbs).toEqual(total);
    expect(Number(p.cbs_value)).toBe(91);
    const [um] = await pendencias("admin");
    expect(um!.opportunityName).toBe("Negócio L25");
    expect(um!.text).toContain("soma de CBS das linhas é diferente do total");
    expect(um!.text).toContain("dois totais diferentes de CBS");
    expect(um!.text).toContain("estado mais o do município");
    expect(um!.text).not.toContain("soma de IBS");
    expect(await pendencias("dono")).toHaveLength(1);
    expect(await pendencias("outro")).toEqual([]);
  });

  it("a versão nova que fecha tira a pendência", async () => {
    expect(await entregar(2, { cbs: 90, ibs: 1 }, certo, certo)).toBe(201);
    expect(await pendencias("admin")).toEqual([]);
  });

  it("M2: a volta da 0308 recusa enquanto houver CBS/IBS gravado", async () => {
    await expect(
      getMigratorDb()
        .transaction()
        .execute(async (trx) => {
          await volta0308(trx as never);
          throw new Error("a volta apagou o valor");
        }),
    ).rejects.toThrow("apagaria o valor");
    const { rows } = await sql<{ n: number }>`select count(*)::int as n from proposals
      where organization_id = ${org.id} and ibs_cbs is not null`.execute(getMigratorDb());
    expect(rows[0]!.n).toBeGreaterThan(0);
  });
});
