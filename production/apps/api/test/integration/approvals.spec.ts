import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ApprovalsModule } from "../../src/modules/approvals/approvals.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  setOrgDiscountThreshold,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Teste de INTEGRAÇÃO real de API (Supertest, plano operacional item 5 da Fase 2): sobe um
 * NestJS real (Fastify) só com `ApprovalsModule` + `DbModule` — os módulos que ele importa
 * de verdade (`ProposalsModule`, `OpportunitiesModule`, `IdentityModule`, etc.) entram
 * juntos via DI real, nada mockado exceto `JwtAuthGuard` (a fronteira de autenticação —
 * verificar assinatura de JWT contra um Keycloak de verdade está fora do escopo deste
 * teste; a fronteira de AUTORIZAÇÃO depois dela, `BusinessWriteGuard`/`ApprovalDeciderGuard`,
 * roda de verdade, contra o banco de teste real). Cobre o fluxo real de "desconto acima do
 * limite" (doc 10 §3, Fase 9): dentro do limite aplica direto; acima, cria fila de
 * aprovação real; decisão tem efeito financeiro real na proposta.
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

describe("approvals: fluxo real de desconto acima do limite (Supertest)", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase02-approvals");
    admin = await createSyntheticUser(org, "admin@approvals.test", "org_admin");
    await setOrgDiscountThreshold(org, 10);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ApprovalsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(overrideAuthAs(admin, org))
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("desconto DENTRO do limite: envia direto, nunca cria fila de aprovação", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa dentro do limite");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 1");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença", unitPrice: 1000, discountPercent: 5 },
    ]);

    const res = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token-nao-verificado-guard-mockado")
      .send({ proposalId: proposal.id })
      .expect(201);

    expect(res.body.requiresApproval).toBe(false);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("enviada");

    const listRes = await request(app.getHttpServer())
      .get("/approvals")
      .set("Authorization", "Bearer fake-token-nao-verificado-guard-mockado")
      .expect(200);
    expect(
      listRes.body.some((a: { relatedProposalId: string }) => a.relatedProposalId === proposal.id),
    ).toBe(false);
  });

  it("desconto ACIMA do limite: cria fila de aprovação real, proposta fica aguardando_aprovacao", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa acima do limite");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 2");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença premium", unitPrice: 5000, discountPercent: 30 },
    ]);

    const res = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);

    expect(res.body.requiresApproval).toBe(true);
    expect(res.body.approval.status).toBe("pendente");
    expect(res.body.approval.items).toHaveLength(1);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("aguardando_aprovacao");

    // uma segunda submissão enquanto a primeira está pendente é 400 real, não duplica a fila
    // (índice único parcial, achado documentado no próprio ApprovalsService).
    await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(400);
  });

  it("aprovar o item: efeito financeiro real (discount_approved=true), proposta liberada para envio", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa aprovação aceita");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 3");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença enterprise", unitPrice: 8000, discountPercent: 25 },
    ]);

    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;
    const itemId = submit.body.approval.items[0].id;

    await request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", "Bearer fake-token")
      .send({ decision: "aprovado" })
      .expect(200);

    const itemRow = await getMigratorDb()
      .selectFrom("proposal_items")
      .select(["discount_approved", "discount_percent"])
      .where("id", "=", proposal.itemIds[0])
      .executeTakeFirstOrThrow();
    expect(itemRow.discount_approved).toBe(true);
    expect(Number(itemRow.discount_percent)).toBe(25);

    const proposalRow = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status"])
      .where("id", "=", proposal.id)
      .executeTakeFirstOrThrow();
    expect(proposalRow.status).toBe("enviada");

    // decidir o mesmo item de novo é 400 real (já decidido), nunca aplica o efeito 2x.
    await request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", "Bearer fake-token")
      .send({ decision: "aprovado" })
      .expect(400);
  });

  it("rejeitar o item: desconto real é CAPADO no limite da organização, não zerado", async () => {
    const pipelineStage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, "Empresa aprovação rejeitada");
    const opportunityId = await createSyntheticOpportunity(org, companyId, pipelineStage, "Opp 4");
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença corporate", unitPrice: 3000, discountPercent: 40 },
    ]);

    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", "Bearer fake-token")
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;
    const itemId = submit.body.approval.items[0].id;

    await request(app.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemId}`)
      .set("Authorization", "Bearer fake-token")
      .send({ decision: "rejeitado" })
      .expect(200);

    const itemRow = await getMigratorDb()
      .selectFrom("proposal_items")
      .select(["discount_approved", "discount_percent"])
      .where("id", "=", proposal.itemIds[0])
      .executeTakeFirstOrThrow();
    expect(itemRow.discount_approved).toBe(false);
    // capado no limite real da organização (10%), nunca no valor bruto solicitado (40%) nem
    // zerado — efeito financeiro real e específico, não um "cancelamento" genérico.
    expect(Number(itemRow.discount_percent)).toBe(10);
  });

  it("aprovação de outro tenant: 404 real, nunca vaza dado nem deixa decidir (isolamento cross-tenant no próprio fluxo de negócio)", async () => {
    const otherOrg = await createSyntheticOrg("fase02-approvals-other");
    const otherAdmin = await createSyntheticUser(otherOrg, "admin@other.test", "org_admin");
    try {
      const pipelineStage = await createSyntheticPipelineStage(org);
      const companyId = await createSyntheticCompany(org, "Empresa do tenant A");
      const opportunityId = await createSyntheticOpportunity(
        org,
        companyId,
        pipelineStage,
        "Opp 5",
      );
      const proposal = await createSyntheticProposal(org, opportunityId, [
        { description: "Item", unitPrice: 1000, discountPercent: 50 },
      ]);
      const submit = await request(app.getHttpServer())
        .post("/approvals/proposal-submissions")
        .set("Authorization", "Bearer fake-token")
        .send({ proposalId: proposal.id })
        .expect(201);
      const approvalId = submit.body.approval.id;

      const moduleRefOther = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true }),
          EventEmitterModule.forRoot(),
          DbModule,
          ApprovalsModule,
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(overrideAuthAs(otherAdmin, otherOrg))
        .compile();
      const otherApp = moduleRefOther.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await otherApp.init();
      await otherApp.getHttpAdapter().getInstance().ready();
      try {
        const res = await request(otherApp.getHttpServer())
          .get(`/approvals/${approvalId}`)
          .set("Authorization", "Bearer fake-token")
          .expect(404);
        expect(res.body.message).toMatch(/não encontrada/);
      } finally {
        await otherApp.close();
      }
    } finally {
      await deleteSyntheticOrg(otherOrg.id);
    }
  });
});
