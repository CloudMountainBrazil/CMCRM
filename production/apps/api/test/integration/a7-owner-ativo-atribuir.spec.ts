import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import { ValueTrailService } from "../../src/modules/value-trail/value-trail.service.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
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
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * A7 (CMCRM-Q2 e CMCRM-Q3, dono, 28/11/2026): dono NOVO de oportunidade é usuário ATIVO nos três
 * caminhos (criar, trocar via serviço/lote, adotar da fila); oportunidade antiga de dono inativado
 * não é reescrita; o lote `atribuir_responsavel` exige o mesmo perfil da fila.
 */
describe("A7: destino ativo + perfil do lote atribuir_responsavel", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let ativo: SyntheticUser;
  let inativo: SyntheticUser;
  let pendente: SyntheticUser;
  let removido: SyntheticUser;
  let companyId: string;
  let stage: Awaited<ReturnType<typeof createSyntheticPipelineStage>>;
  let opportunities: OpportunitiesService;
  let analytics: AnalyticsService;
  const tarefasCriadas: unknown[] = [];

  beforeAll(async () => {
    org = await createSyntheticOrg("a7-owner-ativo");
    admin = await createSyntheticUser(org, "admin@a7.test", "org_admin");
    ativo = await createSyntheticUser(org, "ativo@a7.test", "member");
    inativo = await createSyntheticUser(org, "inativo@a7.test", "member");
    pendente = await createSyntheticUser(org, "pendente@a7.test", "member");
    removido = await createSyntheticUser(org, "removido@a7.test", "member");
    const db = getMigratorDb();
    for (const [u, status] of [
      [inativo, "inativo"],
      [pendente, "convite-pendente"],
      [removido, "removido"],
    ] as const) {
      await db.updateTable("users").set({ status }).where("id", "=", u.id).execute();
    }
    stage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa A7");
    const presalesMudo = { avisarMudancaDaOportunidade: async () => undefined } as never;
    opportunities = new OpportunitiesService(
      getAppDb(),
      new ValueTrailService(getAppDb()),
      presalesMudo,
    );
    const tasks = {
      create: async (_t: unknown, _e: unknown, dto: unknown) => {
        tarefasCriadas.push(dto);
        return {};
      },
    } as never;
    analytics = new AnalyticsService(
      opportunities,
      null as never,
      tasks,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );
  }, 30000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function oportunidade(nome: string, ownerId: string | null) {
    const id = await createSyntheticOpportunity(org, companyId, stage, nome);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: ownerId })
      .where("id", "=", id)
      .execute();
    return id;
  }
  async function donoDe(id: string) {
    const r = await getMigratorDb()
      .selectFrom("opportunities")
      .select("owner_user_id")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return r.owner_user_id;
  }
  const ctx = () => tenantOf(org, admin);

  it("criar: dono inativo/pendente/removido recusa; dono ativo passa", async () => {
    for (const alvo of [inativo, pendente, removido]) {
      await expect(
        opportunities.create(ctx(), admin.email, {
          name: "Nova A7",
          companyId,
          pipelineId: stage.pipelineId,
          stageId: stage.stageId,
          ownerUserId: alvo.id,
        } as never),
      ).rejects.toThrow(/usuário ativo/);
    }
    const criada = await opportunities.create(ctx(), admin.email, {
      name: "Nova A7 ok",
      companyId,
      pipelineId: stage.pipelineId,
      stageId: stage.stageId,
      ownerUserId: ativo.id,
    } as never);
    expect(await donoDe(criada.id)).toBe(ativo.id);
  });

  it("trocar (serviço): dono inativo recusa e o dono não muda; ativo passa; mesmo dono inativo reenviado não recusa", async () => {
    const id = await oportunidade("Troca A7", admin.id);
    await expect(
      opportunities.update(ctx(), admin.email, id, { ownerUserId: inativo.id } as never),
    ).rejects.toThrow(/usuário ativo/);
    expect(await donoDe(id)).toBe(admin.id);
    await opportunities.update(ctx(), admin.email, id, { ownerUserId: ativo.id } as never);
    expect(await donoDe(id)).toBe(ativo.id);

    // Oportunidade antiga cujo dono foi inativado: continua legível e editável sem reescrita.
    const antiga = await oportunidade("Antiga A7", inativo.id);
    await opportunities.update(ctx(), admin.email, antiga, {
      name: "Antiga A7 renomeada",
      ownerUserId: inativo.id,
    } as never);
    expect(await donoDe(antiga)).toBe(inativo.id);
    const lida = await opportunities.findById(ctx(), admin.email, antiga);
    expect(lida.id).toBe(antiga);
  });

  it("adotar da fila: dono inativo recusa e a oportunidade segue sem dono; ativo passa", async () => {
    const id = await oportunidade("Fila A7", null);
    await expect(
      opportunities.assignUnassigned(ctx(), admin.email, id, inativo.id),
    ).rejects.toThrow(/usuário ativo/);
    expect(await donoDe(id)).toBeNull();
    await opportunities.assignUnassigned(ctx(), admin.email, id, ativo.id);
    expect(await donoDe(id)).toBe(ativo.id);
  });

  it("lote atribuir_responsavel: pre-vendas 403; org_admin/executivo/gestor passam; inativo falha por item", async () => {
    const presales = await createSyntheticUser(org, "presales@a7.test", "member");
    await assignProfileBySlug(org, presales.id, "pre-vendas");
    const exec = await createSyntheticUser(org, "exec@a7.test", "member");
    await assignProfileBySlug(org, exec.id, "executivo-comercial");
    const gestor = await createSyntheticUser(org, "gestor@a7.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");

    const alvo = await oportunidade("Lote presales", admin.id);
    await expect(
      analytics.bulkAction(tenantOf(org, presales), presales.email, {
        action: "atribuir_responsavel",
        entity: "opportunity",
        entityIds: [alvo],
        assigneeUserId: ativo.id,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await donoDe(alvo)).toBe(admin.id);

    for (const quem of [admin, exec, gestor]) {
      const id = await oportunidade(`Lote ${quem.email}`, quem.id);
      const r = await analytics.bulkAction(tenantOf(org, quem), quem.email, {
        action: "atribuir_responsavel",
        entity: "opportunity",
        entityIds: [id],
        assigneeUserId: ativo.id,
      });
      expect(r.succeeded, quem.email).toBe(1);
      expect(await donoDe(id)).toBe(ativo.id);
    }

    const idInativo = await oportunidade("Lote inativo", admin.id);
    const r = await analytics.bulkAction(ctx(), admin.email, {
      action: "atribuir_responsavel",
      entity: "opportunity",
      entityIds: [idInativo],
      assigneeUserId: inativo.id,
    });
    expect(r.failed).toBe(1);
    expect(r.results[0]!.error).toMatch(/usuário ativo/);
    expect(await donoDe(idInativo)).toBe(admin.id);

    // criar_tarefa em lote NÃO muda: o pré-vendas continua passando.
    const t = await analytics.bulkAction(tenantOf(org, presales), presales.email, {
      action: "criar_tarefa",
      entity: "opportunity",
      entityIds: [alvo],
      taskTitle: "Tarefa A7",
    });
    expect(t.succeeded).toBe(1);
    expect(tarefasCriadas).toHaveLength(1);
  });

  it("oportunidade sem dono (owner nulo) segue visível ao admin", async () => {
    const id = await oportunidade("Sem dono A7", null);
    const lida = await opportunities.findById(ctx(), admin.email, id);
    expect(lida.id).toBe(id);
    expect(BadRequestException).toBeDefined();
  });
});
