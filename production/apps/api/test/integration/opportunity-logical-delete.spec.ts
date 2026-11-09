import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  type SyntheticOrg,
  type SyntheticPipelineStage,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * D-EXCLUIR-OPORTUNIDADE (decisão do dono, 08/11/2026): `DELETE /opportunities/:id` é
 * exclusão LÓGICA (migration 0105, `deleted_at`) — só Administrador da Organização, só
 * enquanto `status = 'aberta'` (ganha/perdida não se desfazem). `JwtAuthGuard` sobrescrito
 * (fronteira de autenticação fora de escopo), `OrgAdminGuard` roda de VERDADE — mesma guarda
 * já coberta genericamente por `org-admin.guard.spec.ts` (member → 403), aqui reexercitada
 * na rota real de exclusão.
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
      OpportunitiesModule,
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

describe("DELETE /opportunities/:id — exclusão lógica (D-EXCLUIR-OPORTUNIDADE, 08/11/2026)", () => {
  let org: SyntheticOrg;
  let companyId: string;
  let stage: SyntheticPipelineStage;
  let admin: SyntheticUser;
  let member: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let memberApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("excluir-oportunidade");
    companyId = await createSyntheticCompany(org, "Empresa Excluir Oportunidade (teste)", {});
    stage = await createSyntheticPipelineStage(org);
    admin = await createSyntheticUser(org, "admin-excluir-oportunidade@teste.cmcrm", "org_admin");
    member = await createSyntheticUser(org, "member-excluir-oportunidade@teste.cmcrm", "member");
    adminApp = await bootAppAs(admin, org);
    memberApp = await bootAppAs(member, org);
  }, 30000);

  afterAll(async () => {
    await adminApp?.close();
    await memberApp?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("member (perfil de negócio, não org_admin) recebe 403 — nunca exclui", async () => {
    const id = await createSyntheticOpportunity(org, companyId, stage, "Member não exclui (teste)");
    const res = await request(memberApp.getHttpServer()).delete(`/opportunities/${id}`);
    expect(res.status).toBe(403);

    const aindaExiste = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["deleted_at"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(aindaExiste.deleted_at).toBeNull();
  });

  it("ganha: org_admin recebe 400, não exclui — ganha/perdida não se desfazem", async () => {
    const id = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Ganha não se exclui (teste)",
    );
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ status: "ganha" })
      .where("id", "=", id)
      .execute();

    const res = await request(adminApp.getHttpServer()).delete(`/opportunities/${id}`);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/ganha.*perdida não se desfazem|abertas podem ser exclu/i);

    const aindaExiste = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["deleted_at"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(aindaExiste.deleted_at).toBeNull();
  });

  it("aberta: org_admin exclui — some da listagem e do detalhe (404), linha continua no banco", async () => {
    const id = await createSyntheticOpportunity(
      org,
      companyId,
      stage,
      "Aberta exclui de verdade (teste)",
    );

    const antes = await request(adminApp.getHttpServer()).get("/opportunities");
    expect(antes.body.map((o: { id: string }) => o.id)).toContain(id);

    const del = await request(adminApp.getHttpServer()).delete(`/opportunities/${id}`);
    expect(del.status).toBe(204);

    const depois = await request(adminApp.getHttpServer()).get("/opportunities");
    expect(depois.body.map((o: { id: string }) => o.id)).not.toContain(id);

    const detalhe = await request(adminApp.getHttpServer()).get(`/opportunities/${id}`);
    expect(detalhe.status).toBe(404);

    const linha = await getMigratorDb()
      .selectFrom("opportunities")
      .select(["id", "deleted_at", "status"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    expect(linha.deleted_at).not.toBeNull();
    expect(linha.status).toBe("aberta");
  });
});
