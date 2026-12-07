import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { BadRequestException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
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

/**
 * S-CRM-07 (dono, 06/12/2026): ganha/perdida PODE voltar a aberta, limpando o desfecho e
 * deixando a linha no histórico; mover para a MESMA etapa é sempre recusado (sem histórico).
 */
describe("OpportunitiesService.moveStage — reabertura e mesma etapa (S-CRM-07)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let companyId: string;
  let pipelineId: string;
  let aberta: string;
  let ganha: string;
  let perdida: string;
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("g3-reopen");
    companyId = await createSyntheticCompany(org, "Empresa S-CRM-07 (teste)", {});
    admin = await createSyntheticUser(org, "admin@g3-reopen.test", "org_admin");
    const db = getMigratorDb();
    const p = await db
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Pipeline S-CRM-07", is_default: true })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    pipelineId = p.id;
    const mk = async (key: string, order: number, type: "aberta" | "ganha" | "perdida") =>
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
          .returning(["id"])
          .executeTakeFirstOrThrow()
      ).id;
    aberta = await mk("negociacao", 1, "aberta");
    ganha = await mk("ganha", 2, "ganha");
    perdida = await mk("perdida", 3, "perdida");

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

  async function nova(nome: string) {
    return createSyntheticOpportunity(org, companyId, { pipelineId, stageId: aberta }, nome);
  }
  async function historico(id: string) {
    return getMigratorDb()
      .selectFrom("opportunity_stage_history")
      .select(["from_stage_id", "to_stage_id"])
      .where("opportunity_id", "=", id)
      .execute();
  }

  it("perdida -> aberta: volta a aberta, limpa o motivo e grava a linha no histórico", async () => {
    const id = await nova("Reabre perdida");
    const t = tenantOf(org, admin);
    const perdeu = await service.moveStage(t, admin.email, id, {
      stageId: perdida,
      outcomeReason: "Perdeu para concorrente",
    });
    expect(perdeu.status).toBe("perdida");
    const volta = await service.moveStage(t, admin.email, id, {
      stageId: aberta,
      outcomeReason: "texto que não deve sobrar",
    });
    expect(volta.status).toBe("aberta");
    expect(volta.stageId).toBe(aberta);
    const row = await getMigratorDb()
      .selectFrom("opportunities")
      .select("outcome_reason")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(row.outcome_reason).toBeNull();
    const h = await historico(id);
    expect(h).toContainEqual({ from_stage_id: perdida, to_stage_id: aberta });
  });

  it("ganha -> aberta: volta a aberta e grava a linha no histórico", async () => {
    const id = await nova("Reabre ganha");
    const t = tenantOf(org, admin);
    await service.moveStage(t, admin.email, id, {
      stageId: ganha,
      expectedCloseDate: "2026-12-01",
    });
    const volta = await service.moveStage(t, admin.email, id, { stageId: aberta });
    expect(volta.status).toBe("aberta");
    expect(await historico(id)).toContainEqual({ from_stage_id: ganha, to_stage_id: aberta });
  });

  it("mesma etapa: recusa com 400 e não grava histórico", async () => {
    const id = await nova("Mesma etapa");
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, id, { stageId: aberta }),
    ).rejects.toThrow(BadRequestException);
    expect(await historico(id)).toHaveLength(0);
  });

  it("mesma etapa terminal (perdida -> perdida): recusa e não troca o motivo", async () => {
    const id = await nova("Perdida duas vezes");
    const t = tenantOf(org, admin);
    await service.moveStage(t, admin.email, id, {
      stageId: perdida,
      outcomeReason: "Motivo original",
    });
    await expect(
      service.moveStage(t, admin.email, id, { stageId: perdida, outcomeReason: "Outro motivo" }),
    ).rejects.toThrow(BadRequestException);
    const row = await getMigratorDb()
      .selectFrom("opportunities")
      .select("outcome_reason")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(row.outcome_reason).toBe("Motivo original");
    expect(await historico(id)).toHaveLength(1);
  });

  // CRM-G3b (migration 0148): o desfecho desfeito fica no histórico (quem, quando, motivo).
  it("G3b: reabrir uma PERDIDA com motivo -> o histórico guarda o desfecho e o motivo anteriores", async () => {
    const id = await nova("G3b perdida");
    const t = tenantOf(org, admin);
    await service.moveStage(t, admin.email, id, {
      stageId: perdida,
      outcomeReason: "Perdeu para concorrente",
    });
    await service.moveStage(t, admin.email, id, { stageId: aberta });
    const rs = await service.listReopenings(t, admin.email, id);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({
      previousStatus: "perdida",
      previousOutcomeReason: "Perdeu para concorrente",
      fromStageId: perdida,
      toStageId: aberta,
      changedByUserId: admin.id,
    });
    expect(rs[0]!.changedAt).toBeInstanceOf(Date);
    // a oportunidade segue limpa (decisão do dono) e a linha de ida (perda) não é "reabertura"
    const row = await getMigratorDb()
      .selectFrom("opportunities")
      .select("outcome_reason")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(row.outcome_reason).toBeNull();
  });

  it("G3b: reabrir uma GANHA -> o histórico guarda o desfecho anterior, sem motivo", async () => {
    const id = await nova("G3b ganha");
    const t = tenantOf(org, admin);
    await service.moveStage(t, admin.email, id, {
      stageId: ganha,
      expectedCloseDate: "2026-12-01",
    });
    await service.moveStage(t, admin.email, id, { stageId: aberta });
    const rs = await service.listReopenings(t, admin.email, id);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({
      previousStatus: "ganha",
      previousOutcomeReason: null,
      fromStageId: ganha,
      toStageId: aberta,
    });
  });

  it("G3b: movimentação comum não gera linha de reabertura", async () => {
    const id = await nova("G3b comum");
    const t = tenantOf(org, admin);
    await service.moveStage(t, admin.email, id, { stageId: perdida, outcomeReason: "Sem verba" });
    expect(await service.listReopenings(t, admin.email, id)).toHaveLength(0);
  });
});
