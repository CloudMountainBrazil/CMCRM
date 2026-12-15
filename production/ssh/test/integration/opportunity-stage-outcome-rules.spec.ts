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
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * U-CRMA-24 (CMCRM-027) — D-GANHO-PERDA, decisão do dono 08/11/2026: ganho exige valor > 0
 * e data de fechamento; perda exige motivo de uma lista fechada quando a organização já tem
 * algum `taxonomy_terms` de kind 'loss_reason' ativo; sem lista, texto livre com mínimo real.
 * Histórico já gravado (oportunidade ganha sem valor, antes desta regra) não é tocado.
 */
describe("OpportunitiesService.moveStage — regras de ganho/perda (D-GANHO-PERDA, 08/11/2026)", () => {
  let org: SyntheticOrg;
  let companyId: string;
  let admin: SyntheticUser;
  let pipelineId: string;
  let stageAberta: SyntheticPipelineStage;
  let stageGanha: { stageId: string };
  let stagePerdida: { stageId: string };
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("ganho-perda");
    companyId = await createSyntheticCompany(org, "Empresa D-GANHO-PERDA (teste)", {});
    admin = await createSyntheticUser(org, "admin-ganho-perda@teste.cmcrm", "org_admin");

    const db = getMigratorDb();
    const pipeline = await db
      .insertInto("pipelines")
      .values({ organization_id: org.id, name: "Pipeline ganho/perda (teste)", is_default: true })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    pipelineId = pipeline.id;

    const aberta = await db
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: pipelineId,
        key: "negociacao",
        name: "Negociação",
        stage_order: 1,
        type: "aberta",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    stageAberta = { pipelineId, stageId: aberta.id };

    const ganha = await db
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: pipelineId,
        key: "ganha",
        name: "Ganha",
        stage_order: 2,
        type: "ganha",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    stageGanha = { stageId: ganha.id };

    const perdida = await db
      .insertInto("stages")
      .values({
        organization_id: org.id,
        pipeline_id: pipelineId,
        key: "perdida",
        name: "Perdida",
        stage_order: 3,
        type: "perdida",
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    stagePerdida = { stageId: perdida.id };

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

  async function criarOportunidade(nome: string, value: string): Promise<string> {
    const id = await createSyntheticOpportunity(org, companyId, stageAberta, nome);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ value })
      .where("id", "=", id)
      .execute();
    return id;
  }

  it("ganha: recusa quando o valor da oportunidade é 0", async () => {
    const id = await criarOportunidade("Sem valor", "0");
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, id, {
        stageId: stageGanha.stageId,
        expectedCloseDate: "2026-12-01",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("ganha: recusa quando falta data de fechamento", async () => {
    const id = await criarOportunidade("Sem data", "50000");
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, id, { stageId: stageGanha.stageId }),
    ).rejects.toThrow(BadRequestException);
  });

  it("ganha: aceita com valor > 0 e data de fechamento", async () => {
    const id = await criarOportunidade("Com valor e data", "50000");
    const atualizada = await service.moveStage(tenantOf(org, admin), admin.email, id, {
      stageId: stageGanha.stageId,
      expectedCloseDate: "2026-12-01",
    });
    expect(atualizada.status).toBe("ganha");
  });

  it("HML87: o aviso de aceite (?ganhar=1) só vira lido quando o ganho acontece", async () => {
    const id = await criarOportunidade("Aviso de aceite", "50000");
    const db = getMigratorDb();
    const aviso = await db
      .insertInto("notifications")
      .values({
        organization_id: org.id,
        user_id: admin.id,
        kind: "presales_demand",
        title: "O cliente aceitou a proposta (teste)",
        route: `/app/opportunities/${id}?ganhar=1`,
      } as never)
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const lido = async () =>
      (
        await db
          .selectFrom("notifications")
          .select("read_at")
          .where("id", "=", aviso.id)
          .executeTakeFirstOrThrow()
      ).read_at;
    // ganho recusado (sem data de fechamento): o aviso continua não lido
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, id, { stageId: stageGanha.stageId }),
    ).rejects.toThrow(BadRequestException);
    expect(await lido()).toBeNull();
    await service.moveStage(tenantOf(org, admin), admin.email, id, {
      stageId: stageGanha.stageId,
      expectedCloseDate: "2026-12-01",
    });
    expect(await lido()).not.toBeNull();
  });

  it("perdida: recusa motivo de 1 caractere quando não há lista cadastrada", async () => {
    const id = await criarOportunidade("Perda motivo curto", "10000");
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, id, {
        stageId: stagePerdida.stageId,
        outcomeReason: "*",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("perdida: aceita motivo com conteúdo real quando não há lista cadastrada", async () => {
    const id = await criarOportunidade("Perda motivo livre", "10000");
    const atualizada = await service.moveStage(tenantOf(org, admin), admin.email, id, {
      stageId: stagePerdida.stageId,
      outcomeReason: "Perdeu para concorrente",
    });
    expect(atualizada.status).toBe("perdida");
  });

  it("perdida: com lista cadastrada, recusa motivo fora da lista", async () => {
    await getMigratorDb()
      .insertInto("taxonomy_terms")
      .values({
        organization_id: org.id,
        kind: "loss_reason",
        slug: "preco",
        label: "Preço",
        sort_order: 0,
        is_active: true,
        is_system: false,
      })
      .execute();
    const id = await criarOportunidade("Perda fora da lista", "10000");
    await expect(
      service.moveStage(tenantOf(org, admin), admin.email, id, {
        stageId: stagePerdida.stageId,
        outcomeReason: "Motivo inventado que não está na lista",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("perdida: com lista cadastrada, aceita motivo da lista", async () => {
    const id = await criarOportunidade("Perda na lista", "10000");
    const atualizada = await service.moveStage(tenantOf(org, admin), admin.email, id, {
      stageId: stagePerdida.stageId,
      outcomeReason: "Preço",
    });
    expect(atualizada.status).toBe("perdida");
  });

  it("histórico já gravado (ganha sem valor, de antes da regra) continua legível", async () => {
    const id = await criarOportunidade("Legado ganho sem valor", "0");
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ status: "ganha", stage_id: stageGanha.stageId })
      .where("id", "=", id)
      .execute();
    const detalhe = await service.findById(tenantOf(org, admin), admin.email, id);
    expect(detalhe.status).toBe("ganha");
    expect(Number(detalhe.value)).toBe(0);
  });
});
