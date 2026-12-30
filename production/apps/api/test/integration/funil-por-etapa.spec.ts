import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AnalyticsModule } from "../../src/modules/analytics/analytics.module.js";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/** R4-3-010: o funil usa a mesma seleção do quadro (etapa atual, permissão, moeda). */
describe("funil por etapa", () => {
  interface Lado {
    org: SyntheticOrg;
    admin: SyntheticUser;
    qualificacao: string;
    ganha: string;
    pipelineId: string;
  }
  let a: Lado;
  let b: Lado;
  let app: NestFastifyApplication;
  let analytics: AnalyticsService;
  let opportunities: OpportunitiesService;

  async function funil(org: SyntheticOrg, name: string, isDefault: boolean) {
    const db = getMigratorDb();
    const pipelineId = (
      await db
        .insertInto("pipelines")
        .values({ organization_id: org.id, name, is_default: isDefault })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    // Os dois funis repetem as MESMAS chaves de etapa.
    const mk = async (order: number, key: string, type: "aberta" | "ganha" | "perdida") =>
      (
        await db
          .insertInto("stages")
          .values({
            organization_id: org.id,
            pipeline_id: pipelineId,
            key,
            name: key,
            stage_order: order,
            type,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    return {
      pipelineId,
      qualificacao: await mk(1, "qualificacao", "aberta"),
      ganha: await mk(2, "ganha", "ganha"),
      perdida: await mk(3, "perdida", "perdida"),
    };
  }

  async function lado(nome: string): Promise<Lado> {
    const org = await createSyntheticOrg(nome);
    const admin = await createSyntheticUser(org, `admin@${nome}.test`, "org_admin");
    const companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    const principal = await funil(org, "Principal", true);
    const outro = await funil(org, "Outro", false);
    const criar = async (
      f: typeof principal,
      etapa: "qualificacao" | "ganha",
      value: string,
      currency: string,
    ) => {
      const id = await createSyntheticOpportunity(
        org,
        companyId,
        { pipelineId: f.pipelineId, stageId: f[etapa] },
        "Negócio",
      );
      await getMigratorDb()
        .updateTable("opportunities")
        .set({
          value,
          currency,
          owner_user_id: admin.id,
          status: etapa === "ganha" ? "ganha" : "aberta",
        })
        .where("id", "=", id)
        .execute();
    };
    await criar(principal, "qualificacao", "100", "BRL");
    await criar(principal, "qualificacao", "70", "USD");
    await criar(principal, "ganha", "300", "BRL");
    await criar(outro, "qualificacao", "900", "BRL");
    return { org, admin, ...principal };
  }

  beforeAll(async () => {
    a = await lado("funil-a");
    b = await lado("funil-b");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        AnalyticsModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    analytics = app.get(AnalyticsService, { strict: false });
    opportunities = app.get(OpportunitiesService, { strict: false });
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(a.org.id);
    await deleteSyntheticOrg(b.org.id);
    await closeTestDbConnections();
  });

  it("relatório: só o funil desenhado, sem perdidas, sem somar moedas", async () => {
    const tenant = tenantOf(a.org, a.admin);
    const { funnel } = await analytics.pipelineOverview(tenant, a.admin.email);
    expect(funnel.map((s) => s.stageId)).toEqual([a.qualificacao, a.ganha]);
    expect(funnel[0]).toMatchObject({ count: 2, value: 100 });
    expect(funnel[0]!.valueByCurrency).toEqual({ BRL: 100, USD: 70 });
    expect(funnel[1]).toMatchObject({ count: 1, value: 300 });
    // O total da etapa é o da lista que o quadro abre.
    const lista = await opportunities.list(tenant, a.admin.email);
    expect(lista.filter((o) => o.stageId === a.qualificacao)).toHaveLength(2);
  });

  it("gestão do Pipeline: só abertas, do funil escolhido; outra organização não entra", async () => {
    const tenant = tenantOf(a.org, a.admin);
    const padrao = await analytics.pipelineManagement(tenant, a.admin.email);
    expect(padrao.funnel.map((s) => [s.stageId, s.count])).toEqual([[a.qualificacao, 2]]);
    const deFora = await analytics.pipelineManagement(tenant, a.admin.email, {
      pipelineId: b.pipelineId,
    });
    expect(deFora.funnel).toEqual([]);
  });
});
