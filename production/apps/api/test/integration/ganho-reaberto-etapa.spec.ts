import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { diaNoFuso } from "db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { measureMetric } from "../../src/modules/analytics/target-measurement.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { PipelinesModule } from "../../src/modules/pipelines/pipelines.module.js";
import { PipelinesService } from "../../src/modules/pipelines/pipelines.service.js";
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

/** R4-9E: ganha, reaberta e ganha de novo conta uma vez, no mês do novo ganho. */
describe("ganho reaberto e histórico das etapas", () => {
  interface Lado {
    org: SyntheticOrg;
    admin: SyntheticUser;
    companyId: string;
    pipelineId: string;
    aberta: string;
    ganha: string;
    entregue: string;
    nova: string;
  }
  let a: Lado;
  let b: Lado;
  let service: OpportunitiesService;
  let pipelines: PipelinesService;
  let app: NestFastifyApplication;

  const hoje = diaNoFuso(new Date(), "America/Sao_Paulo");
  // O mês é o do calendário de São Paulo, o mesmo de `hoje`: tirado de `new Date()` em UTC,
  // o teste olhava o mês seguinte das 21h às 24h do último dia.
  const mesesAtras = (n: number) => {
    const [ano, mes] = hoje.split("-").map(Number) as [number, number];
    return new Date(Date.UTC(ano, mes - 1 - n, 15, 15));
  };

  async function lado(nome: string): Promise<Lado> {
    const org = await createSyntheticOrg(nome);
    const companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    const admin = await createSyntheticUser(org, `admin@${nome}.test`, "org_admin");
    const db = getMigratorDb();
    const pipelineId = (
      await db
        .insertInto("pipelines")
        .values({ organization_id: org.id, name: "Funil", is_default: true })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const mk = async (order: number, key: string, type: "aberta" | "ganha") =>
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
      org,
      admin,
      companyId,
      pipelineId,
      aberta: await mk(1, "aberta", "aberta"),
      ganha: await mk(2, "ganha", "ganha"),
      entregue: await mk(3, "entregue", "ganha"),
      nova: await mk(4, "nova", "aberta"),
    };
  }

  beforeAll(async () => {
    a = await lado("reab-a");
    b = await lado("reab-b");
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
        PipelinesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
    pipelines = app.get(PipelinesService);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(a.org.id);
    await deleteSyntheticOrg(b.org.id);
    await closeTestDbConnections();
  });

  async function negocio(l: Lado) {
    const id = await createSyntheticOpportunity(
      l.org,
      l.companyId,
      { pipelineId: l.pipelineId, stageId: l.aberta },
      "Negócio",
    );
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ value: "1000", owner_user_id: l.admin.id })
      .where("id", "=", id)
      .execute();
    return id;
  }

  const mover = (l: Lado, id: string, stageId: string, extra: Record<string, string> = {}) =>
    service.moveStage(tenantOf(l.org, l.admin), l.admin.email, id, {
      stageId,
      expectedCloseDate: hoje,
      ...extra,
    });

  async function receitaNoMes(l: Lado, id: string, dia: Date) {
    const closed = (await service.listClosed(tenantOf(l.org, l.admin), l.admin.email)).filter(
      (o) => o.id === id,
    );
    return measureMetric(
      "receita_ganha",
      {
        ownerIds: null,
        periodStart: new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth(), 1, 3)),
        periodEnd: new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth() + 1, 1, 3) - 1),
      },
      { closed, open: [], meetings: [], tasksCompleted: [], communications: [], responseHours: [] },
    );
  }

  it("perdida, ganha há dois meses, reaberta e ganha hoje: só o novo ganho conta", async () => {
    const id = await negocio(a);
    await mover(a, id, a.ganha);
    // Primeiro ganho no passado, direto no histórico (o registro é do dia do teste).
    await getMigratorDb()
      .updateTable("opportunity_stage_history")
      .set({ changed_at: mesesAtras(2).toISOString() })
      .where("opportunity_id", "=", id)
      .execute();
    expect(await receitaNoMes(a, id, mesesAtras(2))).toBe(1000);
    await mover(a, id, a.aberta);
    expect(await receitaNoMes(a, id, mesesAtras(2))).toBe(0);
    expect(await receitaNoMes(a, id, mesesAtras(0))).toBe(0);
    await mover(a, id, a.ganha);
    expect(await receitaNoMes(a, id, mesesAtras(2))).toBe(0);
    expect(await receitaNoMes(a, id, mesesAtras(0))).toBe(1000);
    // Trocar entre etapas ganhas não é ganhar de novo.
    await getMigratorDb()
      .updateTable("opportunity_stage_history")
      .set({ changed_at: mesesAtras(1).toISOString() })
      .where("opportunity_id", "=", id)
      .where("to_stage_id", "=", a.ganha)
      .where("changed_at", ">", mesesAtras(1))
      .execute();
    await mover(a, id, a.entregue);
    expect(await receitaNoMes(a, id, mesesAtras(1))).toBe(1000);
    expect(await receitaNoMes(a, id, mesesAtras(0))).toBe(0);
  });

  it("etapa já usada não muda de tipo: o histórico não é reinterpretado", async () => {
    const id = await negocio(a);
    await mover(a, id, a.ganha);
    const tenant = tenantOf(a.org, a.admin);
    // Etapa com negócio dentro e etapa que só aparece no histórico.
    await expect(pipelines.updateStage(tenant, a.ganha, { type: "aberta" })).rejects.toThrow(
      "já tem histórico",
    );
    await expect(pipelines.updateStage(tenant, a.aberta, { type: "ganha" })).rejects.toThrow(
      "já tem histórico",
    );
    // Repetir o mesmo tipo e mudar o nome continuam valendo; etapa sem uso muda.
    await pipelines.updateStage(tenant, a.ganha, { type: "ganha", name: "Fechada" });
    await pipelines.updateStage(tenant, a.nova, { type: "ganha" });
    expect(await receitaNoMes(a, id, mesesAtras(0))).toBe(1000);
  });

  it("o uso de outra organização não trava nem é alcançado", async () => {
    await pipelines.updateStage(tenantOf(b.org, b.admin), b.ganha, { type: "aberta" });
    await expect(
      pipelines.updateStage(tenantOf(b.org, b.admin), a.entregue, { type: "aberta" }),
    ).rejects.toThrow("não encontrada");
  });
});
