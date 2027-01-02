import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { down as volta0308 } from "../../../../packages/db/migrations/0308_cbs_ibs_da_proposta.js";
import { DbModule } from "../../src/db/db.module.js";
import {
  cbsIbsNaoFechaNoBanco,
  divergenciasDeCbsIbs,
} from "../../src/modules/presales-inbound/inbound-contract.js";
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

  async function entregar(
    version: number,
    taxes: object,
    ibs_cbs: object,
    linha: object | (object | undefined)[],
    proposta = "prop-l25",
  ) {
    const linhas = Array.isArray(linha) ? linha : [linha];
    const r = await service.registrarProposta(
      {} as VerifiedPair,
      "dem-l25",
      `chave-l25-${proposta}-${version}`,
      {
        presales_proposal_id: proposta,
        version,
        status: "sent",
        proposal_type: "commercial",
        total_value: 1000,
        currency: "BRL",
        taxes,
        ibs_cbs,
        items: linhas.map((l, i) => ({
          description: `Item ${i}`,
          quantity: 1,
          unit_price: 1000,
          line_total: 1000,
          ibs_cbs: l,
        })),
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

  it("LOTE27: o filtro do banco marca exatamente as que a regra marca", async () => {
    type T = {
      marca: "soma ao preco";
      cbs: number;
      ibs: number;
      ibs_uf?: number;
      ibs_mun?: number;
    };
    const v = (cbs: number, ibs: number, uf?: number, mun?: number): T => ({
      marca,
      cbs,
      ibs,
      ...(uf === undefined ? {} : { ibs_uf: uf }),
      ...(mun === undefined ? {} : { ibs_mun: mun }),
    });
    const casos: Record<string, { total: T; linhas: (T | undefined)[]; taxes?: object }> = {
      fecha: { total: v(0.3, 1), linhas: [v(0.1, 0.5), v(0.2, 0.5)] },
      somaCbs: { total: v(0.31, 1), linhas: [v(0.1, 0.5), v(0.2, 0.5)] },
      somaIbs: { total: v(90, 1.01), linhas: [v(90, 1)] },
      doisCbs: { total: v(90, 1), linhas: [v(90, 1)], taxes: { cbs: 90.01 } },
      doisIbs: { total: v(90, 1), linhas: [v(90, 1)], taxes: { ibs: 2 } },
      totalReparte: { total: v(90, 1, 0.5, 0.49), linhas: [v(90, 1)] },
      linhaReparte: { total: v(90, 1), linhas: [v(90, 1, 0.5, 0.49)] },
      soEstado: { total: v(90, 1, 0.4), linhas: [v(90, 1, 0.4)] },
      linhaSemCampo: { total: v(90, 1), linhas: [v(90, 1), undefined] },
      faltaTudo: { total: v(90, 1), linhas: [undefined] },
      zeros: { total: v(0, 0), linhas: [undefined] },
    };
    const esperadas: string[] = [];
    for (const [nome, c] of Object.entries(casos)) {
      expect(await entregar(1, c.taxes ?? {}, c.total, c.linhas, `prop-eq-${nome}`)).toBe(201);
      const impostos = (c.taxes ?? {}) as { cbs?: number; ibs?: number };
      if (divergenciasDeCbsIbs(c.total, c.linhas, impostos).length)
        esperadas.push(`prop-eq-${nome}`);
    }
    const marcadas = await getMigratorDb()
      .selectFrom("proposals as p")
      .innerJoin("presales_proposal_provenance as pr", "pr.proposal_id", "p.id")
      .select("pr.presales_proposal_id as id")
      .where("p.organization_id", "=", org.id)
      .where("pr.presales_proposal_id", "like", "prop-eq-%")
      .where(cbsIbsNaoFechaNoBanco())
      .execute();
    expect(marcadas.map((m) => m.id).sort()).toEqual(esperadas.sort());
    expect(esperadas).toHaveLength(7);
    expect(await pendencias("admin")).toHaveLength(7);
  });

  it("LOTE27: 500 propostas mais novas que fecham não somem com a divergência antiga", async () => {
    const antes = (await pendencias("admin")).length;
    expect(await entregar(3, {}, { marca, cbs: 91, ibs: 1 }, [certo], "prop-antiga")).toBe(201);
    for (let i = 0; i < 500; i++) {
      expect(await entregar(3, {}, certo, [certo], `prop-nova-${i}`)).toBe(201);
    }
    const { rows } = await sql<{ antes: number; depois: number; total: number }>`
      with a as (select p.created_at from proposals p
        join presales_proposal_provenance pr on pr.proposal_id = p.id
        where p.organization_id = ${org.id} and pr.presales_proposal_id = 'prop-antiga')
      select count(*) filter (where p.created_at < a.created_at)::int as antes,
        count(*) filter (where p.created_at > a.created_at)::int as depois,
        count(*)::int as total
      from proposals p, a where p.organization_id = ${org.id} and p.ibs_cbs is not null
        and p.archived_at is null and p.presales_discarded_at is null`.execute(getMigratorDb());
    expect(rows[0]).toMatchObject({ depois: 500 });
    expect(await pendencias("admin")).toHaveLength(antes + 1);
  }, 240_000);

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
