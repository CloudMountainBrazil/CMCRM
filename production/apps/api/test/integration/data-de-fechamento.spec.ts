import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { measureMetric } from "../../src/modules/analytics/target-measurement.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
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

/** Em que mês o negócio fechado conta: a entrada em etapa do tipo do desfecho atual. */
describe("data de fechamento de negócio reaberto", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let companyId: string;
  let pipelineId: string;
  let aberta: string;
  let ganha: string;
  let contrato: string;
  let perdida: string;
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("data-fechamento");
    companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    admin = await createSyntheticUser(org, "admin@data-fechamento.test", "org_admin");
    const db = getMigratorDb();
    pipelineId = (
      await db
        .insertInto("pipelines")
        .values({ organization_id: org.id, name: "Funil", is_default: true })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const mk = async (order: number, type: "aberta" | "ganha" | "perdida", key: string = type) =>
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
    aberta = await mk(1, "aberta");
    ganha = await mk(2, "ganha");
    perdida = await mk(3, "perdida");
    contrato = await mk(4, "ganha", "contrato");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  /** Move pela regra real e depois data a linha do histórico (o registro é sempre "agora"). */
  async function fechar(id: string, stageId: string, dia: string) {
    await service.moveStage(tenantOf(org, admin), admin.email, id, {
      stageId,
      expectedCloseDate: dia,
      ...(stageId === perdida ? { outcomeReason: "Preço" } : {}),
    });
    await getMigratorDb()
      .updateTable("opportunity_stage_history")
      .set({ changed_at: new Date(`${dia}T12:00:00Z`) })
      .where("opportunity_id", "=", id)
      .where("to_stage_id", "=", stageId)
      // só a linha recém-gravada: as anteriores já estão datadas em 2025
      .where("changed_at", ">", new Date("2026-01-01T00:00:00Z"))
      .execute();
  }

  const reabrir = (id: string) =>
    service.moveStage(tenantOf(org, admin), admin.email, id, { stageId: aberta });

  async function receita(passos: [string, string | null][]) {
    const id = await createSyntheticOpportunity(
      org,
      companyId,
      { pipelineId, stageId: aberta },
      "Negócio",
    );
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ value: "100000" })
      .where("id", "=", id)
      .execute();
    for (const [stageId, dia] of passos) {
      if (dia) await fechar(id, stageId, dia);
      else await reabrir(id);
    }
    const closed = await service.listClosed(tenantOf(org, admin), admin.email);
    const dele = closed.filter((o) => o.id === id);
    const mes = (inicio: string, fim: string) =>
      measureMetric(
        "receita_ganha",
        {
          ownerIds: null,
          periodStart: new Date(`${inicio}T00:00:00Z`),
          periodEnd: new Date(`${fim}T23:59:59Z`),
        },
        {
          closed: dele,
          open: [],
          meetings: [],
          tasksCompleted: [],
          communications: [],
          responseHours: [],
        },
      );
    return {
      out: mes("2025-10-01", "2025-10-31"),
      nov: mes("2025-11-01", "2025-11-30"),
      dez: mes("2025-12-01", "2025-12-31"),
      closedAt: new Date(dele[0]!.closedAt).toISOString().slice(0, 10),
    };
  }

  it("perdido em novembro, reaberto, ganho em dezembro: conta em dezembro", async () => {
    const r = await receita([
      [perdida, "2025-11-10"],
      [aberta, null],
      [ganha, "2025-12-10"],
    ]);
    expect(r).toMatchObject({ nov: 0, dez: 100000, closedAt: "2025-12-10" });
  });

  it("ganho em novembro, reaberto, perdido em dezembro: a perda é de dezembro", async () => {
    const r = await receita([
      [ganha, "2025-11-10"],
      [aberta, null],
      [perdida, "2025-12-10"],
    ]);
    expect(r).toMatchObject({ nov: 0, dez: 0, closedAt: "2025-12-10" });
  });

  it("ganho, reaberto e ganho de novo: conta no novo ganho (dono, 26/12)", async () => {
    const r = await receita([
      [ganha, "2025-10-10"],
      [aberta, null],
      [ganha, "2025-12-10"],
    ]);
    expect(r).toMatchObject({ out: 0, dez: 100000, closedAt: "2025-12-10" });
  });

  it("ganho três vezes: vale o último", async () => {
    const r = await receita([
      [ganha, "2025-10-10"],
      [aberta, null],
      [ganha, "2025-11-10"],
      [aberta, null],
      [ganha, "2025-12-10"],
    ]);
    expect(r).toMatchObject({ out: 0, nov: 0, dez: 100000, closedAt: "2025-12-10" });
  });

  it("de uma etapa ganha para outra, sem reabrir: a data não muda", async () => {
    const r = await receita([
      [ganha, "2025-10-10"],
      [contrato, "2025-12-10"],
    ]);
    expect(r).toMatchObject({ out: 100000, dez: 0, closedAt: "2025-10-10" });
  });

  it("ganho simples", async () => {
    const r = await receita([[ganha, "2025-11-10"]]);
    expect(r).toMatchObject({ nov: 100000, dez: 0, closedAt: "2025-11-10" });
  });

  it("perdido simples", async () => {
    const r = await receita([[perdida, "2025-11-10"]]);
    expect(r).toMatchObject({ nov: 0, dez: 0, closedAt: "2025-11-10" });
  });
});
