import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ProposalsModule } from "../../src/modules/proposals/proposals.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticProposal,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Decisão do dono (11/10/2026): o menu "Propostas" virou lista GLOBAL em vez de "Not Found".
 * `proposals` não tem coluna própria de escopo (ver cabeçalho de `ProposalsService`) — a lista
 * global reaplica o MESMO recorte fino por perfil que `OpportunitiesService.list()` já aplica,
 * por JOIN com `opportunities`. Sem isso o tenant continuaria coberto por RLS, mas um perfil
 * `pre-vendas` passaria a ver proposta de oportunidade de outro vendedor — vazamento de dado
 * comercial DENTRO da mesma organização. Este é o único teste de escopo que existe hoje para
 * `proposals` (a análise da fase não achou nenhum).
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

async function bootAppAs(user: SyntheticUser, org: SyntheticOrg): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true }),
      EventEmitterModule.forRoot(),
      DbModule,
      ProposalsModule,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("proposals: lista global respeita o escopo de perfil (Supertest)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let preVendas: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let preVendasApp: NestFastifyApplication;
  let proposalDoPreVendasId: string;
  let proposalForaDoEscopoId: string;
  let opportunityDoPreVendasId: string;
  let opportunityForaDoEscopoId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase5-proposals-global-list");
    admin = await createSyntheticUser(org, "admin@proposals-global.test", "org_admin");
    preVendas = await createSyntheticUser(org, "pre-vendas@proposals-global.test", "member");
    await assignProfileBySlug(org, preVendas.id, "pre-vendas");

    const companyId = await createSyntheticCompany(org, "Empresa teste lista global");
    const pipelineStage = await createSyntheticPipelineStage(org);

    opportunityDoPreVendasId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Negócio do pre-vendas",
    );
    opportunityForaDoEscopoId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Negócio de outro vendedor",
    );
    // `createSyntheticOpportunity` não aceita owner/presales — grava direto, mesmo padrão já
    // usado por este arquivo de helpers para FK que o fixture não precisa parametrizar.
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ presales_user_id: preVendas.id })
      .where("id", "=", opportunityDoPreVendasId)
      .execute();

    const proposalDoPreVendas = await createSyntheticProposal(org, opportunityDoPreVendasId, [
      { description: "Item do pre-vendas", unitPrice: 1000, discountPercent: 0 },
    ]);
    proposalDoPreVendasId = proposalDoPreVendas.id;
    const proposalForaDoEscopo = await createSyntheticProposal(org, opportunityForaDoEscopoId, [
      { description: "Item fora do escopo", unitPrice: 2000, discountPercent: 0 },
    ]);
    proposalForaDoEscopoId = proposalForaDoEscopo.id;

    adminApp = await bootAppAs(admin, org);
    preVendasApp = await bootAppAs(preVendas, org);
  });

  afterAll(async () => {
    await adminApp.close();
    await preVendasApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("org_admin vê as duas propostas da organização (escopo sem recorte)", async () => {
    const res = await request(adminApp.getHttpServer())
      .get("/proposals")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const ids = (res.body as Array<{ id: string }>).map((p) => p.id);
    expect(ids).toContain(proposalDoPreVendasId);
    expect(ids).toContain(proposalForaDoEscopoId);
  });

  it("pre-vendas vê só a proposta da oportunidade dele, não a de fora do escopo", async () => {
    const res = await request(preVendasApp.getHttpServer())
      .get("/proposals")
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const ids = (res.body as Array<{ id: string }>).map((p) => p.id);
    expect(ids).toContain(proposalDoPreVendasId);
    expect(ids).not.toContain(proposalForaDoEscopoId);
  });

  /**
   * `?opportunityId=` preserva o comportamento ANTIGO (critério de aceite da fase): continua
   * filtrando por uma única oportunidade e continua aplicando o MESMO recorte por
   * `assertOpportunityReadAccess` (404, não vaza existência) — a lista global é um CAMINHO
   * NOVO, não uma troca do que já existia em produção.
   */
  it("?opportunityId= continua filtrando por uma oportunidade só, sem trazer a outra", async () => {
    const res = await request(adminApp.getHttpServer())
      .get(`/proposals?opportunityId=${opportunityDoPreVendasId}`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    const ids = (res.body as Array<{ id: string }>).map((p) => p.id);
    expect(ids).toEqual([proposalDoPreVendasId]);
  });

  it("?opportunityId= de fora do escopo continua 404 para o pre-vendas (comportamento antigo intacto)", async () => {
    const res = await request(preVendasApp.getHttpServer())
      .get(`/proposals?opportunityId=${opportunityForaDoEscopoId}`)
      .set("Authorization", "Bearer fake-token")
      .expect(404);
    expect(res.body.message).toMatch(/oportunidade não encontrada/);
  });
});
