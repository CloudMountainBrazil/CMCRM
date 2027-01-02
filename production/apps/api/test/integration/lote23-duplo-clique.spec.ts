import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { ValidationPipe, type ExecutionContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import { OpportunityProductsModule } from "../../src/modules/opportunity-products/opportunity-products.module.js";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProduct,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  setOrgDiscountSelfDecisionAllowed,
  setOrgDiscountThreshold,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-LOTE23 (D1): dois cliques de verdade, em paralelo. Para a prova não depender de sorte, o
 * teste segura a linha disputada enquanto os dois pedidos entram e só então a solta: sem trava no
 * serviço, os dois leem o estado velho e os dois gravam.
 */
describe("LOTE23: o segundo clique não grava outra vez", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let etapa: SyntheticPipelineStage;
  let ganha: string;
  let perdida: string;
  let companyId: string;
  const db = () => getMigratorDb();

  beforeAll(async () => {
    org = await createSyntheticOrg("lote23-clique");
    admin = await createSyntheticUser(org, "admin@lote23.test", "org_admin");
    await setOrgDiscountThreshold(org, 10);
    await setOrgDiscountSelfDecisionAllowed(org, true);
    etapa = await createSyntheticPipelineStage(org);
    const nova = async (key: "ganha" | "perdida", ordem: number) =>
      (
        await db()
          .insertInto("stages")
          .values({
            organization_id: org.id,
            pipeline_id: etapa.pipelineId,
            key,
            name: key,
            stage_order: ordem,
            type: key,
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      ).id;
    ganha = await nova("ganha", 2);
    perdida = await nova("perdida", 3);
    companyId = await createSyntheticCompany(org, "Empresa LOTE23");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
        ProposalsModule,
        ApprovalsModule,
        OpportunityProductsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: admin.id, actorUserId: admin.id };
          req.authClaims = { email: admin.email, sub: admin.id };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.listen(0, "127.0.0.1");
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function negocio(nome: string) {
    return createSyntheticOpportunity(org, companyId, etapa, nome);
  }

  /** Segura a linha, dispara os dois pedidos, espera os dois chegarem ao banco e solta. */
  async function doisCliques(
    tabela: string,
    coluna: string,
    valor: string,
    pedido: () => request.Test,
  ): Promise<number[]> {
    let disparados!: Promise<request.Response[]>;
    await db()
      .transaction()
      .execute(async (trx) => {
        await sql`select 1 from ${sql.table(tabela)} where ${sql.ref(coluna)} = ${valor} for update`.execute(
          trx,
        );
        disparados = Promise.all([pedido().then((r) => r), pedido().then((r) => r)]);
        await new Promise((ok) => setTimeout(ok, 1_500));
      });
    return (await disparados).map((r) => r.status).sort((a, b) => a - b);
  }

  const historico = (id: string) =>
    db()
      .selectFrom("opportunity_stage_history")
      .select(["id", "to_stage_id"])
      .where("opportunity_id", "=", id)
      .execute();

  const mover = (id: string, corpo: object) => () =>
    request(app.getHttpServer()).patch(`/opportunities/${id}/stage`).send(corpo);

  it("ganhar, reabrir e perder: uma transição cada", async () => {
    const id = await negocio("Dois cliques");

    const ganho = await doisCliques(
      "opportunities",
      "id",
      id,
      mover(id, { stageId: ganha, expectedCloseDate: "2026-12-20" }),
    );
    expect(ganho).toEqual([200, 400]);
    expect(await historico(id)).toHaveLength(1);

    const reaberto = await doisCliques(
      "opportunities",
      "id",
      id,
      mover(id, { stageId: etapa.stageId }),
    );
    expect(reaberto).toEqual([200, 400]);
    expect(await historico(id)).toHaveLength(2);

    const perda = await doisCliques(
      "opportunities",
      "id",
      id,
      mover(id, { stageId: perdida, outcomeReason: "Sem orçamento neste ano" }),
    );
    expect(perda).toEqual([200, 400]);
    expect(await historico(id)).toHaveLength(3);
  });

  it("enviar proposta: um envio", async () => {
    const id = await negocio("Envio");
    const proposta = await createSyntheticProposal(org, id, [
      { description: "Licença", unitPrice: 100, discountPercent: 5 },
    ]);
    const status = await doisCliques("proposals", "id", proposta.id, () =>
      request(app.getHttpServer())
        .post("/approvals/proposal-submissions")
        .send({ proposalId: proposta.id }),
    );
    expect(status).toEqual([201, 409]);
  });

  it("descartar proposta: um descarte", async () => {
    const id = await negocio("Descarte");
    const proposta = await createSyntheticProposal(org, id, [
      { description: "Licença", unitPrice: 100, discountPercent: 0 },
    ]);
    const status = await doisCliques("proposals", "id", proposta.id, () =>
      request(app.getHttpServer()).post(`/proposals/${proposta.id}/discard`),
    );
    expect(status).toEqual([201, 409]);
  });

  it("aprovar: uma decisão e um aviso a quem pediu", async () => {
    const id = await negocio("Aprovação");
    const proposta = await createSyntheticProposal(
      org,
      id,
      [{ description: "Licença", unitPrice: 1000, discountPercent: 20 }],
      admin.id,
    );
    const { body } = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .send({ proposalId: proposta.id })
      .expect(201);
    const aprovacao = body.approval as { id: string; items: Array<{ id: string }> };
    const item = aprovacao.items[0]!.id;
    const avisos = async () =>
      (
        await db()
          .selectFrom("notifications")
          .select("id")
          .where("organization_id", "=", org.id)
          .execute()
      ).length;
    const antes = await avisos();

    const status = await doisCliques("approval_items", "id", item, () =>
      request(app.getHttpServer())
        .patch(`/approvals/${aprovacao.id}/items/${item}`)
        .send({ decision: "aprovado", justification: "Cliente estratégico" }),
    );
    expect(status).toEqual([200, 400]);
    expect((await avisos()) - antes).toBeLessThanOrEqual(1);
    const linha = await db()
      .selectFrom("proposals")
      .select("status")
      .where("id", "=", proposta.id)
      .executeTakeFirstOrThrow();
    expect(linha.status).toBe("enviada");
  });

  it("promover itens a proposta: uma versão", async () => {
    const id = await negocio("Promoção");
    const produto = await createSyntheticProduct(org, "Produto", "100.00");
    await request(app.getHttpServer())
      .post(`/opportunity-products?opportunityId=${id}`)
      .send({ productId: produto, quantity: 1 })
      .expect(201);
    const status = await doisCliques("opportunity_products", "opportunity_id", id, () =>
      request(app.getHttpServer()).post(`/opportunity-products/promote?opportunityId=${id}`),
    );
    expect(status).toEqual([201, 409]);
    const propostas = await db()
      .selectFrom("proposals")
      .select("id")
      .where("opportunity_id", "=", id)
      .execute();
    expect(propostas).toHaveLength(1);
  });

  it("relatório não conta a passagem repetida que já está gravada", async () => {
    const id = await negocio("Repetida antiga");
    const linha = {
      organization_id: org.id,
      opportunity_id: id,
      from_stage_id: etapa.stageId,
      to_stage_id: ganha,
      changed_by_user_id: admin.id,
    };
    const base = Date.now() - 60_000;
    await db()
      .insertInto("opportunity_stage_history")
      .values([0, 300].map((ms) => ({ ...linha, changed_at: new Date(base + ms).toISOString() })))
      .execute();
    const vistas = await app
      .get(OpportunitiesService)
      .listStageTransitions(tenantOf(org), admin.email);
    expect(vistas.filter((v) => v.opportunityId === id)).toHaveLength(1);
    expect(await historico(id)).toHaveLength(2); // a trilha fica inteira
  });
});
