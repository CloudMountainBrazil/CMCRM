import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { PipelinesModule } from "../../src/modules/pipelines/pipelines.module.js";
import { PipelinesService } from "../../src/modules/pipelines/pipelines.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CMCRM-042 (QA E2E 08/11/2026): pipeline/etapa nunca tinham `DELETE` real (só "Desativar"
 * etapa), e o nome de etapa repetido dentro do mesmo pipeline passava (só a `key` derivada
 * tinha unicidade, migration 0005). Conserto: exclusão real com guarda de "em uso" (409 com
 * contagem — a FK de `opportunities.stage_id`/`pipeline_id` não sabe de exclusão lógica, então
 * a contagem conta TODA oportunidade, inclusive a já excluída logicamente) e unicidade de
 * nome por pipeline (migration 0106, `lower(trim(name))`), mensagem em português.
 */
describe("PipelinesService — exclusão real e unicidade de nome de etapa (CMCRM-042)", () => {
  let org: SyntheticOrg;
  let companyId: string;
  let pipelineId: string;
  let service: PipelinesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("pipeline-exclusao-042");
    companyId = await createSyntheticCompany(org, "Empresa CMCRM-042 (teste)", {});

    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, PipelinesModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(PipelinesService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  beforeAll(async () => {
    const created = await service.createPipeline(tenantOf(org), { name: "Pipeline 042 (teste)" });
    pipelineId = created.id;
  });

  it("nome duplicado: recusa em português ao criar etapa com nome já usado no pipeline", async () => {
    await service.createStage(tenantOf(org), pipelineId, { name: "Qualificação" });
    await expect(
      service.createStage(tenantOf(org), pipelineId, { name: "  qualificação  " }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.createStage(tenantOf(org), pipelineId, { name: "Qualificação" }),
    ).rejects.toMatchObject({ message: expect.stringMatching(/já tem uma etapa chamada/) });
  });

  it("nome duplicado: recusa em português ao renomear etapa para um nome já usado no pipeline", async () => {
    const a = await service.createStage(tenantOf(org), pipelineId, { name: "Negociação 042" });
    await service.createStage(tenantOf(org), pipelineId, { name: "Proposta 042" });
    await expect(
      service.updateStage(tenantOf(org), a.id, { name: "Proposta 042" }),
    ).rejects.toThrow(ConflictException);
  });

  it("DELETE etapa em uso → 409 com a contagem de oportunidades", async () => {
    const stage = await service.createStage(tenantOf(org), pipelineId, {
      name: "Etapa em uso (teste)",
    });
    await createSyntheticOpportunity(
      org,
      companyId,
      { pipelineId, stageId: stage.id },
      "Oportunidade bloqueando exclusão de etapa",
    );
    await expect(service.removeStage(tenantOf(org), stage.id)).rejects.toMatchObject({
      message: expect.stringMatching(/1 oportunidade\(s\) estão nesta etapa/),
    });
  });

  it("DELETE pipeline em uso → 409 com a contagem de oportunidades", async () => {
    const stage = await service.createStage(tenantOf(org), pipelineId, {
      name: "Etapa para pipeline em uso (teste)",
    });
    await createSyntheticOpportunity(
      org,
      companyId,
      { pipelineId, stageId: stage.id },
      "Oportunidade bloqueando exclusão de pipeline",
    );
    await expect(service.removePipeline(tenantOf(org), pipelineId)).rejects.toMatchObject({
      message: expect.stringMatching(/oportunidade\(s\) usam este pipeline/),
    });
  });

  it("DELETE etapa sem oportunidade: exclui de verdade e fecha o buraco na ordem", async () => {
    const livre = await service.createPipeline(tenantOf(org), { name: "Pipeline livre (teste)" });
    const s1 = await service.createStage(tenantOf(org), livre.id, { name: "S1" });
    const s2 = await service.createStage(tenantOf(org), livre.id, { name: "S2" });
    const s3 = await service.createStage(tenantOf(org), livre.id, { name: "S3" });
    expect([s1.order, s2.order, s3.order]).toEqual([1, 2, 3]);

    await service.removeStage(tenantOf(org), s2.id);

    const restantes = await getMigratorDb()
      .selectFrom("stages")
      .select(["id", "stage_order as order"])
      .where("pipeline_id", "=", livre.id)
      .orderBy("stage_order", "asc")
      .execute();
    expect(restantes.map((r) => r.id)).toEqual([s1.id, s3.id]);
    expect(restantes.map((r) => r.order)).toEqual([1, 2]);

    await expect(
      getMigratorDb().selectFrom("stages").select("id").where("id", "=", s2.id).executeTakeFirst(),
    ).resolves.toBeUndefined();
  });

  it("DELETE pipeline sem oportunidade: exclui o pipeline e as próprias etapas", async () => {
    const vazio = await service.createPipeline(tenantOf(org), { name: "Pipeline vazio (teste)" });
    await service.createStage(tenantOf(org), vazio.id, { name: "Única etapa" });

    await service.removePipeline(tenantOf(org), vazio.id);

    await expect(service.updatePipeline(tenantOf(org), vazio.id, {})).rejects.toThrow(
      NotFoundException,
    );
    const etapasRestantes = await getMigratorDb()
      .selectFrom("stages")
      .select("id")
      .where("pipeline_id", "=", vazio.id)
      .execute();
    expect(etapasRestantes).toEqual([]);
  });
});
