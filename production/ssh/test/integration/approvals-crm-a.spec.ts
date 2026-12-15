import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  setOrgDiscountSelfDecisionAllowed,
  setOrgDiscountThreshold,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-A (S-CRM-03 e N-CRM-B04, decisões do dono de 06/12/2026):
 * - rejeitar item de desconto exige ser o gestor direto do vendedor ou administrador;
 * - se TODOS os itens forem rejeitados a proposta volta a RASCUNHO (não vai ao cliente);
 * - a aprovação pendente também avisa o gestor direto, e o solicitante é avisado da decisão.
 */
function overrideAuthAs(user: SyntheticUser, org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
      req.authClaims = { email: user.email, sub: user.id };
      return true;
    },
  };
}

describe("CRM-A: rejeição com alçada, rascunho quando tudo é rejeitado e avisos", () => {
  const AUTH = "Bearer fake-token";
  let org: SyntheticOrg;
  let solicitante: SyntheticUser; // org_admin que submete
  let decisor: SyntheticUser; // org_admin que decide
  let gestor: SyntheticUser; // gestor direto do vendedor
  let outroGestor: SyntheticUser; // gestor-comercial de outra equipe
  let vendedor: SyntheticUser;
  let colega: SyntheticUser; // dono da oportunidade na equipe do outro gestor
  const apps: NestFastifyApplication[] = [];
  let appSolicitante: NestFastifyApplication;
  let appDecisor: NestFastifyApplication;
  let appGestor: NestFastifyApplication;
  let appOutro: NestFastifyApplication;

  async function appAs(user: SyntheticUser): Promise<NestFastifyApplication> {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ApprovalsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(user, org))
      .compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    apps.push(app);
    return app;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-a-aprovacoes");
    solicitante = await createSyntheticUser(org, "solicitante@crm-a.test", "org_admin");
    decisor = await createSyntheticUser(org, "decisor@crm-a.test", "org_admin");
    gestor = await createSyntheticUser(org, "gestor@crm-a.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    outroGestor = await createSyntheticUser(org, "outro-gestor@crm-a.test", "member");
    await assignProfileBySlug(org, outroGestor.id, "gestor-comercial");
    vendedor = await createSyntheticUser(org, "vendedor@crm-a.test", "member");
    const equipe = await createSyntheticTeam(org, "Equipe CRM-A", gestor.id);
    await assignUserToTeam(vendedor.id, equipe);
    colega = await createSyntheticUser(org, "colega@crm-a.test", "member");
    const equipeOutro = await createSyntheticTeam(org, "Equipe outro gestor CRM-A", outroGestor.id);
    await assignUserToTeam(colega.id, equipeOutro);
    await setOrgDiscountThreshold(org, 10);
    await setOrgDiscountSelfDecisionAllowed(org, false);

    appSolicitante = await appAs(solicitante);
    appDecisor = await appAs(decisor);
    appGestor = await appAs(gestor);
    appOutro = await appAs(outroGestor);
  });

  afterAll(async () => {
    for (const app of apps) await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function submeter(discounts: number[], nome: string, ownerId: string = vendedor.id) {
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, `Empresa ${nome}`);
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, `Opp ${nome}`);
    // O recorte de visibilidade das aprovações segue o dono da oportunidade (equipe do gestor).
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: ownerId })
      .where("id", "=", opportunityId)
      .execute();
    const proposal = await createSyntheticProposal(
      org,
      opportunityId,
      discounts.map((discountPercent, index) => ({
        description: `Item ${index + 1}`,
        unitPrice: 3000,
        discountPercent,
      })),
      vendedor.id,
    );
    const res = await request(appSolicitante.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", AUTH)
      .send({ proposalId: proposal.id })
      .expect(201);
    return {
      proposal,
      approvalId: res.body.approval.id as string,
      itemIds: (res.body.approval.items as { id: string }[]).map((item) => item.id),
    };
  }

  const decidir = (
    app: NestFastifyApplication,
    approvalId: string,
    itemId: string,
    decision: "aprovado" | "rejeitado",
  ) =>
    request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", AUTH)
      .send({ decision, justification: "motivo de teste" });

  async function statusDe(proposalId: string): Promise<string> {
    const row = await getMigratorDb()
      .selectFrom("proposals")
      .select("status")
      .where("id", "=", proposalId)
      .executeTakeFirstOrThrow();
    return row.status;
  }

  async function notificacoes(userId: string, approvalId: string) {
    return getMigratorDb()
      .selectFrom("notifications")
      .select(["kind", "title", "read_at"])
      .where("user_id", "=", userId)
      .where("source_id", "=", approvalId)
      .execute();
  }

  it("S-CRM-03a: gestor de OUTRA equipe não rejeita o item (403) e nada é gravado", async () => {
    // Oportunidade na equipe do outro gestor (ele a enxerga), proposta criada pelo vendedor da
    // equipe A: o outro gestor tem visão, mas não é o gestor direto de quem criou a proposta.
    const { proposal, approvalId, itemIds } = await submeter(
      [40],
      "rejeita-outro-gestor",
      colega.id,
    );
    const res = await decidir(appOutro, approvalId, itemIds[0]!, "rejeitado").expect(403);
    expect(res.body.message).toMatch(/gestor direto/);

    const item = await getMigratorDb()
      .selectFrom("approval_items")
      .select("status")
      .where("id", "=", itemIds[0]!)
      .executeTakeFirstOrThrow();
    expect(item.status).toBe("pendente");
    const row = await getMigratorDb()
      .selectFrom("proposal_items")
      .select("discount_percent")
      .where("id", "=", proposal.itemIds[0]!)
      .executeTakeFirstOrThrow();
    expect(Number(row.discount_percent)).toBe(40);
  });

  it("S-CRM-03a: o gestor direto do vendedor rejeita (200) e o desconto é capado", async () => {
    const { proposal, approvalId, itemIds } = await submeter([40], "rejeita-gestor-direto");
    await decidir(appGestor, approvalId, itemIds[0]!, "rejeitado").expect(200);
    const row = await getMigratorDb()
      .selectFrom("proposal_items")
      .select("discount_percent")
      .where("id", "=", proposal.itemIds[0]!)
      .executeTakeFirstOrThrow();
    expect(Number(row.discount_percent)).toBe(10);
  });

  it("S-CRM-03b: TODOS os itens rejeitados — a proposta volta a rascunho, não vai ao cliente", async () => {
    const { proposal, approvalId, itemIds } = await submeter([40, 25], "tudo-rejeitado");
    await decidir(appDecisor, approvalId, itemIds[0]!, "rejeitado").expect(200);
    expect(await statusDe(proposal.id)).toBe("aguardando_aprovacao");
    await decidir(appDecisor, approvalId, itemIds[1]!, "rejeitado").expect(200);

    expect(await statusDe(proposal.id)).toBe("rascunho");
    const approval = await getMigratorDb()
      .selectFrom("approvals")
      .select("status")
      .where("id", "=", approvalId)
      .executeTakeFirstOrThrow();
    expect(approval.status).toBe("rejeitada");
    const sent = await getMigratorDb()
      .selectFrom("proposals")
      .select("sent_at")
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(sent.sent_at).toBeNull();
  });

  it("parcial (um aprovado, um rejeitado): a proposta segue para enviada", async () => {
    const { proposal, approvalId, itemIds } = await submeter([25, 40], "parcial");
    await decidir(appDecisor, approvalId, itemIds[0]!, "aprovado").expect(200);
    await decidir(appDecisor, approvalId, itemIds[1]!, "rejeitado").expect(200);
    expect(await statusDe(proposal.id)).toBe("enviada");
  });

  it("N-CRM-B04: a aprovação pendente avisa o gestor direto e os administradores", async () => {
    const { approvalId } = await submeter([25], "aviso-pendente");
    const doGestor = await notificacoes(gestor.id, approvalId);
    expect(doGestor.map((n) => n.kind)).toEqual(["aprovacao_pendente"]);
    for (const admin of [solicitante, decisor]) {
      expect(
        (await notificacoes(admin.id, approvalId)).some((n) => n.kind === "aprovacao_pendente"),
      ).toBe(true);
    }
    const doOutro = await notificacoes(outroGestor.id, approvalId);
    expect(doOutro).toHaveLength(0);
  });

  it("N-CRM-B04: ao decidir o último item o solicitante é avisado do resultado", async () => {
    const { approvalId, itemIds } = await submeter([40], "aviso-decisao");
    expect(
      (await notificacoes(solicitante.id, approvalId)).filter(
        (n) => n.kind === "aprovacao_decidida",
      ),
    ).toHaveLength(0);
    await decidir(appDecisor, approvalId, itemIds[0]!, "rejeitado").expect(200);

    const avisos = (await notificacoes(solicitante.id, approvalId)).filter(
      (n) => n.kind === "aprovacao_decidida",
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.title).toMatch(/rejeitada/);
    expect(avisos[0]!.read_at).toBeNull();
  });

  it("N-CRM-B04: decisão PARCIAL (item pendente) não avisa; só o último item avisa, uma vez", async () => {
    const { approvalId, itemIds } = await submeter([40, 25], "aviso-parcial");
    const avisosDecisao = async () =>
      (await notificacoes(solicitante.id, approvalId)).filter(
        (n) => n.kind === "aprovacao_decidida",
      );
    await decidir(appDecisor, approvalId, itemIds[0]!, "rejeitado").expect(200);
    expect(await avisosDecisao()).toHaveLength(0);
    await decidir(appDecisor, approvalId, itemIds[1]!, "aprovado").expect(200);
    expect(await avisosDecisao()).toHaveLength(1);
  });

  async function marcarProposta(proposalId: string, status: string) {
    await getMigratorDb()
      .updateTable("proposals")
      .set({ status })
      .where("id", "=", proposalId)
      .execute();
  }

  it("SEGINFO: sem alçada, proposta JÁ ACEITA => 403 (não 409), aprovando ou rejeitando", async () => {
    // Oportunidade na equipe do outro gestor: ele enxerga, mas não é o gestor direto do vendedor.
    const { proposal, approvalId, itemIds } = await submeter([40], "sem-alcada-aceita", colega.id);
    await marcarProposta(proposal.id, "aceita");
    expect((await decidir(appOutro, approvalId, itemIds[0]!, "rejeitado")).status).toBe(403);
    expect((await decidir(appOutro, approvalId, itemIds[0]!, "aprovado")).status).toBe(403);
    // Quem tem alçada e acesso continua recebendo o 409 do estado.
    expect((await decidir(appDecisor, approvalId, itemIds[0]!, "aprovado")).status).toBe(409);
  });

  it("SEGINFO: fora do escopo, proposta em estado inválido => 404 (não 409 nem 403)", async () => {
    const { proposal, approvalId, itemIds } = await submeter([40], "fora-escopo-aceita");
    await marcarProposta(proposal.id, "aceita");
    expect((await decidir(appOutro, approvalId, itemIds[0]!, "aprovado")).status).toBe(404);
    expect((await decidir(appOutro, approvalId, itemIds[0]!, "rejeitado")).status).toBe(404);
  });
});
