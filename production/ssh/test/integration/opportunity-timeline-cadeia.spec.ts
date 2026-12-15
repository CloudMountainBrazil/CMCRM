import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { NotFoundException } from "@nestjs/common";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { marcosDoNegocio } from "../../src/modules/opportunities/opportunity-timeline.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";
import { withTenant } from "db";

/**
 * CRM-CADEIA (14/12/2026, dono): a aba Histórico passa a mostrar a LINHA DO TEMPO DO NEGÓCIO a quem vê a
 * oportunidade (sem o detalhe técnico da auditoria); quem não vê a oportunidade não vê a linha do tempo.
 */
describe("OpportunitiesService.listTimeline — linha do tempo do negócio", () => {
  let org: SyntheticOrg;
  let service: OpportunitiesService;
  let app: NestFastifyApplication;
  let admin: Awaited<ReturnType<typeof createSyntheticUser>>;
  let vendedor: Awaited<ReturnType<typeof createSyntheticUser>>;
  let outro: Awaited<ReturnType<typeof createSyntheticUser>>;
  let companyId: string;
  let pipelineId: string;
  let etapaAberta: string;
  let etapaNegociacao: string;
  let etapaGanha: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("cadeia-timeline");
    companyId = await createSyntheticCompany(org, "Empresa Timeline (teste)", {});
    admin = await createSyntheticUser(org, "admin@cadeia-tl.test", "org_admin");
    vendedor = await createSyntheticUser(org, "vendedor@cadeia-tl.test", "member");
    await assignProfileBySlug(org, vendedor.id, "executivo-comercial");
    outro = await createSyntheticUser(org, "outro@cadeia-tl.test", "member");
    await assignProfileBySlug(org, outro.id, "executivo-comercial");
    const db = getMigratorDb();
    pipelineId = (
      await db
        .insertInto("pipelines")
        .values({ organization_id: org.id, name: "Pipeline TL", is_default: true })
        .returning(["id"])
        .executeTakeFirstOrThrow()
    ).id;
    const mk = async (key: string, order: number, type: "aberta" | "ganha" | "perdida") =>
      (
        await db
          .insertInto("stages")
          .values({
            organization_id: org.id,
            pipeline_id: pipelineId,
            key,
            name: `Etapa ${key}`,
            stage_order: order,
            type,
          })
          .returning(["id"])
          .executeTakeFirstOrThrow()
      ).id;
    etapaAberta = await mk("qualificacao", 1, "aberta");
    etapaNegociacao = await mk("negociacao", 2, "aberta");
    etapaGanha = await mk("ganha", 3, "ganha");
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

  async function oportunidade(dono: string, origin?: string): Promise<string> {
    return (
      await getMigratorDb()
        .insertInto("opportunities")
        .values({
          organization_id: org.id,
          name: "Negócio da linha do tempo",
          company_id: companyId,
          pipeline_id: pipelineId,
          stage_id: etapaAberta,
          owner_user_id: dono,
          value: "10000",
          ...(origin ? { origin } : {}),
        })
        .returning(["id"])
        .executeTakeFirstOrThrow()
    ).id;
  }

  it("mostra criação pelo Pré-vendas, etapa, proposta enviada/aceita, aprovação e ganho — só marcos de negócio", async () => {
    const id = await oportunidade(vendedor.id, "presales");
    const t = tenantOf(org, admin);
    await service.moveStage(t, admin.email, id, { stageId: etapaNegociacao });
    const db = getMigratorDb();
    const proposta = (
      await db
        .insertInto("proposals")
        .values({ organization_id: org.id, opportunity_id: id, version: 1, total_value: "9000" })
        .returning(["id"])
        .executeTakeFirstOrThrow()
    ).id;
    await withTenant(db, { organizationId: org.id, actorUserId: vendedor.id }, async (trx) => {
      await trx
        .updateTable("proposals")
        .set({ status: "enviada", sent_at: new Date().toISOString() })
        .where("id", "=", proposta)
        .execute();
      const aprov = await trx
        .insertInto("approvals")
        .values({
          organization_id: org.id,
          category: "desconto",
          subject: "Desconto especial",
          requested_by_user_id: vendedor.id,
          related_opportunity_id: id,
          related_proposal_id: proposta,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      await trx
        .updateTable("approvals")
        .set({ status: "aprovada" })
        .where("id", "=", aprov.id)
        .execute();
      await trx
        .updateTable("proposals")
        .set({ status: "aceita" })
        .where("id", "=", proposta)
        .execute();
    });
    await service.moveStage(t, admin.email, id, {
      stageId: etapaGanha,
      expectedCloseDate: "2026-12-14",
    });

    // o vendedor DONO vê a linha do tempo
    const { items } = await service.listTimeline(tenantOf(org, vendedor), vendedor.email, id);
    const tipos = items.map((i) => i.kind);
    expect(tipos).toEqual(
      expect.arrayContaining([
        "criada",
        "etapa",
        "proposta_criada",
        "proposta_enviada",
        "aprovacao_pedida",
        "aprovacao_concedida",
        "proposta_aceita",
        "ganha",
      ]),
    );
    expect(items.find((i) => i.kind === "criada")?.title).toBe(
      "Oportunidade criada pelo Pré-vendas",
    );
    expect(items.find((i) => i.kind === "proposta_enviada")).toMatchObject({
      title: "Proposta v1 enviada ao cliente",
      detail: expect.stringContaining("9.000"),
    });
    expect(items.filter((i) => i.kind === "etapa").map((i) => i.title)).toContain(
      "Mudou para a etapa Etapa negociacao",
    );
    // ordem: mais recente primeiro
    const datas = items.map((i) => i.at);
    expect([...datas].sort().reverse()).toEqual(datas);
    // nada técnico no que sai
    const bruto = JSON.stringify(items);
    for (const proibido of [
      "stage_id",
      "organization_id",
      "entity_table",
      "changes",
      "owner_user_id",
      id,
    ]) {
      expect(bruto).not.toContain(proibido);
    }
  });

  it("quem não vê a oportunidade não vê a linha do tempo (404); o administrador vê", async () => {
    const id = await oportunidade(vendedor.id);
    await expect(service.listTimeline(tenantOf(org, outro), outro.email, id)).rejects.toThrow(
      NotFoundException,
    );
    const { items } = await service.listTimeline(tenantOf(org, admin), admin.email, id);
    expect(items.some((i) => i.kind === "criada")).toBe(true);
  });

  it("troca de responsável e perda entram com os nomes e o motivo", async () => {
    const id = await oportunidade(vendedor.id);
    const t = tenantOf(org, admin);
    await service.assignOwner(t, admin.email, id, outro.id);
    const perdida = (
      await getMigratorDb()
        .insertInto("stages")
        .values({
          organization_id: org.id,
          pipeline_id: pipelineId,
          key: `perdida-${id.slice(0, 4)}`,
          name: "Perdida",
          stage_order: 9,
          type: "perdida",
        })
        .returning(["id"])
        .executeTakeFirstOrThrow()
    ).id;
    await service.moveStage(t, admin.email, id, { stageId: perdida, outcomeReason: "Preço" });
    const { items } = await service.listTimeline(t, admin.email, id);
    expect(items.find((i) => i.kind === "responsavel")).toMatchObject({
      title: `Responsável passou a ser ${outro.email}`,
      detail: `Responsável anterior: ${vendedor.email}`,
    });
    expect(items.find((i) => i.kind === "perdida")).toMatchObject({ detail: "Motivo: Preço" });
  });
});

describe("marcosDoNegocio — regra pura", () => {
  const nomes = { stageName: () => null, userName: () => null };
  it("ignora edição técnica e linha de outra tabela", () => {
    const r = marcosDoNegocio(
      [
        {
          id: "1",
          createdAt: "2026-12-14T10:00:00Z",
          actorName: "A",
          entityTable: "opportunities",
          action: "update",
          changes: { old: { name: "x", updated_at: 1 }, new: { name: "y", updated_at: 2 } },
        },
        {
          id: "2",
          createdAt: "2026-12-14T10:01:00Z",
          actorName: "A",
          entityTable: "documents",
          action: "insert",
          changes: { old: null, new: { id: "d" } },
        },
      ],
      nomes,
    );
    expect(r).toEqual([]);
  });
  it("proposta recusada e descartada", () => {
    const r = marcosDoNegocio(
      [
        {
          id: "1",
          createdAt: "2026-12-14T10:00:00Z",
          actorName: null,
          entityTable: "proposals",
          action: "update",
          changes: {
            old: { version: 2, status: "enviada", presales_discarded_at: null },
            new: { version: 2, status: "recusada", presales_discarded_at: "2026-12-14" },
          },
        },
      ],
      nomes,
    );
    expect(r.map((m) => m.kind).sort()).toEqual(["proposta_descartada", "proposta_recusada"]);
  });
});
