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
 * CRM-NEG D2 (decisão do dono, 06/12/2026): "15–30% decide o gestor direto; 30–50% exceção,
 * decide o administrador (o Diretor só se for gestor direto). Rejeitar exige a mesma alçada de
 * aprovar." A fila diz, por item, se QUEM LÊ pode decidir — a tela só mostra o botão a quem o
 * `PATCH` deixa. O backend não foi afrouxado: o Diretor que não é gestor direto continua com 403.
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

describe("CRM-NEG D2: a fila diz quem pode decidir (mesma alçada do PATCH)", () => {
  const AUTH = "Bearer fake-token";
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let gestor: SyntheticUser; // gestor direto do vendedor
  let diretor: SyntheticUser; // Diretor Comercial que NÃO é gestor direto
  let vendedor: SyntheticUser;
  const apps: NestFastifyApplication[] = [];
  let appAdmin: NestFastifyApplication;
  let appGestor: NestFastifyApplication;
  let appDiretor: NestFastifyApplication;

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
    org = await createSyntheticOrg("crm-neg-alcada");
    admin = await createSyntheticUser(org, "admin@crm-neg.test", "org_admin");
    gestor = await createSyntheticUser(org, "gestor@crm-neg.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    diretor = await createSyntheticUser(org, "diretor@crm-neg.test", "member");
    await assignProfileBySlug(org, diretor.id, "diretor-comercial");
    vendedor = await createSyntheticUser(org, "vendedor@crm-neg.test", "member");
    const equipe = await createSyntheticTeam(org, "Equipe CRM-NEG", gestor.id);
    await assignUserToTeam(vendedor.id, equipe);
    await setOrgDiscountThreshold(org, 10);
    await setOrgDiscountSelfDecisionAllowed(org, false);
    appAdmin = await appAs(admin);
    appGestor = await appAs(gestor);
    appDiretor = await appAs(diretor);
  });

  afterAll(async () => {
    for (const app of apps) await app.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function submeter(discounts: number[], nome: string) {
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, `Empresa ${nome}`);
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, `Opp ${nome}`);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: vendedor.id })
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
    const res = await request(appAdmin.getHttpServer())
      .post("/approvals/proposal-submissions")
      .set("Authorization", AUTH)
      .send({ proposalId: proposal.id })
      .expect(201);
    return {
      approvalId: res.body.approval.id as string,
      itemIds: (res.body.approval.items as { id: string }[]).map((item) => item.id),
    };
  }

  async function leitura(app: NestFastifyApplication, approvalId: string) {
    const res = await request(app.getHttpServer())
      .get(`/approvals/${approvalId}`)
      .set("Authorization", AUTH)
      .expect(200);
    return res.body as {
      deciderLabel: string | null;
      items: { id: string; viewerCanApprove: boolean | null; viewerCanReject: boolean | null }[];
    };
  }

  it("Diretor que não é gestor direto: não decide (flags false) e o 403 do PATCH continua", async () => {
    const { approvalId, itemIds } = await submeter([25], "diretor");
    const lido = await leitura(appDiretor, approvalId);
    expect(lido.items[0]!.viewerCanApprove).toBe(false);
    expect(lido.items[0]!.viewerCanReject).toBe(false);
    expect(lido.deciderLabel).toBe("gestor@crm-neg.test");
    await request(appDiretor.getHttpServer())
      .patch(`/approvals/${approvalId}/items/${itemIds[0]!}`)
      .set("Authorization", AUTH)
      .send({ decision: "aprovado", justification: "motivo de teste" })
      .expect(403);
  });

  it("gestor direto decide a faixa 15-30%; a exceção 30-50% fica com o administrador", async () => {
    const { approvalId } = await submeter([25, 40], "gestor");
    const lido = await leitura(appGestor, approvalId);
    expect(lido.items.map((i) => i.viewerCanApprove)).toEqual([true, false]);
    expect(lido.items.map((i) => i.viewerCanReject)).toEqual([true, true]);
  });

  it("administrador decide as duas faixas (aprovar e rejeitar)", async () => {
    const { approvalId } = await submeter([25, 40], "admin");
    const lido = await leitura(appAdmin, approvalId);
    expect(lido.items.map((i) => i.viewerCanApprove)).toEqual([true, true]);
    expect(lido.items.map((i) => i.viewerCanReject)).toEqual([true, true]);
  });
});
