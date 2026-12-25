import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { LossReasonsService } from "../../src/modules/pipelines/loss-reasons.service.js";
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

describe("Motivo da perda só da lista (24/12/2026)", () => {
  let org: SyntheticOrg;
  let companyId: string;
  let admin: SyntheticUser;
  let pipelineId: string;
  let stageAberta: SyntheticPipelineStage;
  let stagePerdida: { stageId: string };
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("motivo-lista");
    companyId = await createSyntheticCompany(org, "Empresa D-GANHO-PERDA (teste)", {});
    admin = await createSyntheticUser(org, "admin-motivo-lista@teste.cmcrm", "org_admin");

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

  async function cadastrar(label: string): Promise<void> {
    await getMigratorDb()
      .insertInto("taxonomy_terms")
      .values({
        organization_id: org.id,
        kind: "loss_reason",
        slug: label.toLowerCase(),
        label,
        sort_order: 0,
        is_active: true,
        is_system: false,
      })
      .execute();
  }

  async function perder(nome: string, outcomeReason: string) {
    const id = await criarOportunidade(nome, "10000");
    return service.moveStage(tenantOf(org, admin), admin.email, id, {
      stageId: stagePerdida.stageId,
      outcomeReason,
    });
  }

  it("grava o nome cadastrado, não a grafia digitada", async () => {
    await cadastrar("Concorrente");
    expect((await perder("Grafia", "  cONCORRENTE ")).outcomeReason).toBe("Concorrente");
  });

  it("sem o motivo Outro cadastrado, 'Outro: texto' é recusado", async () => {
    await expect(perder("Outro fechado", "Outro: fusão do cliente")).rejects.toThrow(
      BadRequestException,
    );
  });

  it("com Outro cadastrado, aceita a explicação e a exige", async () => {
    await cadastrar("Outro");
    expect((await perder("Outro aberto", "outro:  fusão do cliente ")).outcomeReason).toBe(
      "Outro: fusão do cliente",
    );
    await expect(perder("Outro vazio", "Outro")).rejects.toThrow(/explique/i);
    await expect(perder("Outro curto", "Outro: x")).rejects.toThrow(/explique/i);
  });

  it("PATCH em negócio perdido não grava motivo fora da lista", async () => {
    const perdida = await perder("Editada", "Concorrente");
    await expect(
      service.update(tenantOf(org, admin), admin.email, perdida.id, {
        outcomeReason: "qualquer coisa",
      }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe("cadastro dos motivos de perda (24/12/2026)", () => {
  let org: SyntheticOrg;
  let service: LossReasonsService;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("motivo-cadastro");
    admin = await createSyntheticUser(org, "admin-motivo-cadastro@teste.cmcrm", "org_admin");
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule],
      providers: [LossReasonsService],
    }).compile();
    service = moduleRef.get(LossReasonsService);
  }, 30000);

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("cria, recusa repetido, desativa (some da lista de quem perde) e exclui", async () => {
    const ctx = tenantOf(org, admin);
    const preco = await service.create(ctx, { label: "Preço" });
    await expect(service.create(ctx, { label: "preço" })).rejects.toThrow(ConflictException);
    await service.update(ctx, preco.id, { active: false });
    expect(await service.list(ctx)).toEqual([]);
    expect(await service.list(ctx, { todos: true })).toHaveLength(1);
    await service.remove(ctx, preco.id);
    expect(await service.list(ctx, { todos: true })).toEqual([]);
  });
});
