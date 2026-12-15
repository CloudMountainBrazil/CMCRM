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
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  setOrgDiscountSelfDecisionAllowed,
  setOrgDiscountThreshold,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-A (S-CRM-01 e N-CRM-B01, SEGINFO, dono 06/12/2026) — a máquina de estados da proposta mora
 * no SERVIÇO: o PATCH não move status fora de `enviada -> aceita|recusada`, e decidir item de uma
 * aprovação cuja proposta já não aguarda aprovação é 409 SEM gravar nada.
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

describe("CRM-A: transição de status da proposta e decisão sobre proposta que já não aguarda", () => {
  let app: NestFastifyApplication;
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  const AUTH = "Bearer fake-token";

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-a-transicao");
    admin = await createSyntheticUser(org, "admin@crm-a-transicao.test", "org_admin");
    await setOrgDiscountThreshold(org, 10);
    await setOrgDiscountSelfDecisionAllowed(org, true);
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
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function novaProposta(discountPercent: number, nome: string) {
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, `Empresa ${nome}`);
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, `Opp ${nome}`);
    return createSyntheticProposal(org, opportunityId, [
      { description: "Licença", unitPrice: 4000, discountPercent },
    ]);
  }

  async function statusDe(proposalId: string): Promise<string> {
    const row = await getMigratorDb()
      .selectFrom("proposals")
      .select("status")
      .where("id", "=", proposalId)
      .executeTakeFirstOrThrow();
    return row.status;
  }

  const patch = (id: string, status: string) =>
    request(app.getHttpServer())
      .patch(`/proposals/${id}`)
      .set("Authorization", AUTH)
      .send({ status });

  it("aguardando_aprovacao: PATCH aceita/recusada/rascunho é 409 e a aprovação segue pendente", async () => {
    const proposal = await novaProposta(30, "aguardando");
    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", AUTH)
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;

    for (const status of ["aceita", "recusada", "rascunho"]) {
      const res = await patch(proposal.id, status).expect(409);
      expect(res.body.message).toMatch(/aguardando_aprovacao/);
    }

    expect(await statusDe(proposal.id)).toBe("aguardando_aprovacao");
    const approval = await getMigratorDb()
      .selectFrom("approvals")
      .select("status")
      .where("id", "=", approvalId)
      .executeTakeFirstOrThrow();
    expect(approval.status).toBe("pendente");
  });

  it("rascunho -> aceita/recusada pula o envio e a alçada: 409", async () => {
    const proposal = await novaProposta(5, "rascunho-pula");
    await patch(proposal.id, "aceita").expect(409);
    await patch(proposal.id, "recusada").expect(409);
    expect(await statusDe(proposal.id)).toBe("rascunho");
  });

  it("enviada -> aceita é 200; depois de decidida não reabre (aceita -> rascunho/recusada: 409)", async () => {
    const proposal = await novaProposta(5, "enviada-aceita");
    await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", AUTH)
      .send({ proposalId: proposal.id })
      .expect(201);
    expect(await statusDe(proposal.id)).toBe("enviada");

    await patch(proposal.id, "enviada").expect(400); // 'enviada' nunca é client-settable (DTO)
    await patch(proposal.id, "aceita").expect(200);
    expect(await statusDe(proposal.id)).toBe("aceita");

    await patch(proposal.id, "rascunho").expect(409);
    await patch(proposal.id, "recusada").expect(409);
    expect(await statusDe(proposal.id)).toBe("aceita");
  });

  it("N-CRM-B01: decidir item com a proposta já aceita é 409 e o item continua pendente", async () => {
    const proposal = await novaProposta(30, "b01");
    const submit = await request(app.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", AUTH)
      .send({ proposalId: proposal.id })
      .expect(201);
    const approvalId = submit.body.approval.id;
    const itemId = submit.body.approval.items[0].id;

    // estado inconsistente de dado antigo/corrida: proposta aceita com aprovação ainda pendente
    await getMigratorDb()
      .updateTable("proposals")
      .set({ status: "aceita" })
      .where("id", "=", proposal.id)
      .execute();

    for (const decision of ["aprovado", "rejeitado"]) {
      await request(app.getHttpServer())
        .patch(`/approvals/${approvalId}/items/${itemId}`)
        .set("Authorization", AUTH)
        .send({ decision, justification: "motivo de teste" })
        .expect(409);
    }

    const item = await getMigratorDb()
      .selectFrom("approval_items")
      .select("status")
      .where("id", "=", itemId)
      .executeTakeFirstOrThrow();
    expect(item.status).toBe("pendente");
    const proposalItem = await getMigratorDb()
      .selectFrom("proposal_items")
      .select(["discount_approved", "discount_percent"])
      .where("id", "=", proposal.itemIds[0])
      .executeTakeFirstOrThrow();
    expect(proposalItem.discount_approved).toBe(false);
    expect(Number(proposalItem.discount_percent)).toBe(30);
  });
});
