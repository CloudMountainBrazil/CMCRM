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

/** R4-8.3: conta a data efetiva confirmada da venda, não o dia do lançamento. */
describe("data efetiva da venda", () => {
  interface Lado {
    org: SyntheticOrg;
    admin: SyntheticUser;
    gestor: SyntheticUser;
    vendedor: SyntheticUser;
    companyId: string;
    pipelineId: string;
    aberta: string;
    ganha: string;
  }
  let a: Lado;
  let b: Lado;
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  const hoje = diaNoFuso(new Date(), "America/Sao_Paulo");
  /** Dia 15 de `n` meses atrás. */
  const mesesAtras = (n: number) => {
    const [ano, mes] = hoje.split("-").map(Number) as [number, number];
    return new Date(Date.UTC(ano, mes - 1 - n, 15)).toISOString().slice(0, 10);
  };

  async function lado(nome: string): Promise<Lado> {
    const org = await createSyntheticOrg(nome);
    const companyId = await createSyntheticCompany(org, "Empresa (teste)", {});
    const admin = await createSyntheticUser(org, `admin@${nome}.test`, "org_admin");
    const gestor = await createSyntheticUser(org, `gestor@${nome}.test`, "org_admin");
    const vendedor = await createSyntheticUser(org, `vendedor@${nome}.test`, "org_admin");
    const db = getMigratorDb();
    const equipe = await db
      .insertInto("teams")
      .values({ organization_id: org.id, name: "Equipe", manager_user_id: gestor.id })
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .updateTable("users")
      .set({ team_id: equipe.id })
      .where("id", "=", vendedor.id)
      .execute();
    const pipelineId = (
      await db
        .insertInto("pipelines")
        .values({ organization_id: org.id, name: "Funil", is_default: true })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;
    const mk = async (order: number, type: "aberta" | "ganha") =>
      (
        await db
          .insertInto("stages")
          .values({
            organization_id: org.id,
            pipeline_id: pipelineId,
            key: type,
            name: type,
            stage_order: order,
            type,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    return {
      org,
      admin,
      gestor,
      vendedor,
      companyId,
      pipelineId,
      aberta: await mk(1, "aberta"),
      ganha: await mk(2, "ganha"),
    };
  }

  beforeAll(async () => {
    a = await lado("venda-a");
    b = await lado("venda-b");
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
      .set({ value: "100000", owner_user_id: l.vendedor.id })
      .where("id", "=", id)
      .execute();
    return id;
  }

  const ganhar = (l: Lado, id: string, extra: Record<string, string>) =>
    service.moveStage(tenantOf(l.org, l.admin), l.admin.email, id, { stageId: l.ganha, ...extra });
  const corrigir = (l: Lado, id: string, effectiveCloseDate: string, justification?: string) =>
    service.corrigirDataDaVenda(tenantOf(l.org, l.admin), l.admin.email, id, {
      effectiveCloseDate,
      justification,
    });

  /** Receita ganha do negócio no mês de `dia`, pela mesma função das metas. */
  async function receitaNoMes(l: Lado, id: string, dia: string) {
    const closed = (await service.listClosed(tenantOf(l.org, l.admin), l.admin.email)).filter(
      (o) => o.id === id,
    );
    const [ano, mes] = dia.split("-").map(Number) as [number, number];
    return measureMetric(
      "receita_ganha",
      {
        ownerIds: null,
        periodStart: new Date(Date.UTC(ano, mes - 1, 1, 3)),
        periodEnd: new Date(Date.UTC(ano, mes, 1, 3) - 1),
      },
      { closed, open: [], meetings: [], tasksCompleted: [], communications: [], responseHours: [] },
    );
  }

  const avisos = (l: Lado, id: string) =>
    getMigratorDb()
      .selectFrom("notifications")
      .select(["user_id", "body"])
      .where("organization_id", "=", l.org.id)
      .where("source_id", "=", id)
      .where("kind", "=", "venda_data_retroativa")
      .execute();

  it("venda lançada agora com data de mês anterior conta no mês da venda, com aviso ao gestor", async () => {
    const id = await negocio(a);
    const data = mesesAtras(1);
    await expect(ganhar(a, id, { effectiveCloseDate: data })).rejects.toThrow("justificativa");
    const detalhe = await ganhar(a, id, {
      effectiveCloseDate: data,
      justification: "Contrato assinado no mês passado",
    });
    expect(diaNoFuso(new Date(detalhe.saleClosedAt!), "America/Sao_Paulo")).toBe(data);
    expect(await receitaNoMes(a, id, data)).toBe(100000);
    expect(await receitaNoMes(a, id, hoje)).toBe(0);
    expect((await avisos(a, id)).map((n) => n.user_id)).toEqual([a.gestor.id]);
    expect(await avisos(b, id)).toEqual([]);
  });

  it("data de hoje não pede justificativa; data futura é recusada", async () => {
    const id = await negocio(a);
    await expect(ganhar(a, id, { effectiveCloseDate: "2999-01-01" })).rejects.toThrow("futuro");
    await ganhar(a, id, { effectiveCloseDate: hoje });
    expect(await receitaNoMes(a, id, hoje)).toBe(100000);
    expect(await avisos(a, id)).toEqual([]);
  });

  it("correção recalcula os dois períodos, guarda a anterior e fica na trilha", async () => {
    const id = await negocio(a);
    const [antes, depois] = [mesesAtras(2), mesesAtras(1)];
    await ganhar(a, id, { effectiveCloseDate: antes, justification: "Assinado antes" });
    await expect(corrigir(a, id, depois)).rejects.toThrow("justificativa");
    await corrigir(a, id, depois, "Data certa do contrato");
    expect(await receitaNoMes(a, id, antes)).toBe(0);
    expect(await receitaNoMes(a, id, depois)).toBe(100000);
    const db = getMigratorDb();
    const linhas = await db
      .selectFrom("opportunity_win_dates")
      .select(["id"])
      .where("opportunity_id", "=", id)
      .execute();
    expect(linhas).toHaveLength(2);
    const trilha = await db
      .selectFrom("audit_log")
      .select("id")
      .where("organization_id", "=", a.org.id)
      .where("entity_table", "=", "opportunity_win_dates")
      .where(
        "entity_id",
        "in",
        linhas.map((l) => l.id),
      )
      .execute();
    expect(trilha).toHaveLength(2);
    expect(await avisos(a, id)).toHaveLength(2);
  });

  it("outra organização não corrige a venda", async () => {
    const id = await negocio(a);
    await ganhar(a, id, { effectiveCloseDate: hoje });
    await expect(corrigir(b, id, mesesAtras(1), "tentativa de fora")).rejects.toThrow(
      "não encontrada",
    );
    expect(await receitaNoMes(b, id, hoje)).toBe(0);
    expect(await receitaNoMes(a, id, hoje)).toBe(100000);
  });

  it("reaberto e ganho de novo: a data nova não pode ser antes da reabertura e conta uma vez", async () => {
    const id = await negocio(a);
    await ganhar(a, id, { effectiveCloseDate: mesesAtras(2), justification: "Primeiro ganho" });
    await service.moveStage(tenantOf(a.org, a.admin), a.admin.email, id, { stageId: a.aberta });
    await expect(
      ganhar(a, id, { effectiveCloseDate: mesesAtras(1), justification: "Antes de reabrir" }),
    ).rejects.toThrow("reabertura");
    await ganhar(a, id, { effectiveCloseDate: hoje });
    expect(await receitaNoMes(a, id, hoje)).toBe(100000);
    expect(await receitaNoMes(a, id, mesesAtras(2))).toBe(0);
  });
});
