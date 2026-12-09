import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import type { ExecutionContext } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { AnalyticsModule } from "../../src/modules/analytics/analytics.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CRM-L3 (item 2): a oportunidade SEM DONO aparece em "Qualidade dos dados" (grupo "Oportunidade sem
 * responsável", que carrega a ação "Atribuir responsável") para quem atribui — inclusive o Gestor,
 * cujo recorte de listagem (a equipe que gerencia) exclui, por definição, o que não tem dono. Quem não
 * atribui (Pré-vendas) segue sem enxergá-la. Falha na 0ec19870: o Gestor recebia o grupo vazio.
 */
function authByHeader(org: SyntheticOrg) {
  return {
    canActivate: (context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      const userId = req.headers["x-test-viewer-id"] as string;
      const email = req.headers["x-test-viewer-email"] as string;
      req.tenantContext = { organizationId: org.id, userId, actorUserId: userId };
      req.authClaims = { email, sub: userId };
      return true;
    },
  };
}

interface Grupo {
  kind: string;
  bulkAction: string | null;
  items: Array<{ entityId: string }>;
}

describe("CRM-L3: oportunidade sem dono na Qualidade dos dados, por perfil", () => {
  let org: SyntheticOrg;
  let app: NestFastifyApplication;
  let gestor: SyntheticUser;
  let executivo: SyntheticUser;
  let preVendas: SyntheticUser;
  let admin: SyntheticUser;
  let semDono: string;

  async function member(email: string, slug: string) {
    const user = await createSyntheticUser(org, email, "member");
    await assignProfileBySlug(org, user.id, slug);
    return user;
  }

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-l3");
    gestor = await member("gestor@crml3.test", "gestor-comercial");
    executivo = await member("exec@crml3.test", "executivo-comercial");
    preVendas = await member("pre@crml3.test", "pre-vendas");
    admin = await createSyntheticUser(org, "admin@crml3.test", "org_admin");
    const stage = await createSyntheticPipelineStage(org);
    semDono = await createSyntheticOpportunity(
      org,
      await createSyntheticCompany(org, "Empresa L3"),
      stage,
      "Negócio sem dono",
    );
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        AnalyticsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(authByHeader(org))
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 90000);

  afterAll(async () => {
    await app?.close();
    if (org) await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function idsSemResponsavel(user: SyntheticUser) {
    const res = await request(app.getHttpServer())
      .get("/analytics/data-quality")
      .set("x-test-viewer-id", user.id)
      .set("x-test-viewer-email", user.email);
    expect(res.status, user.email).toBe(200);
    const grupo = (res.body as { groups: Grupo[] }).groups.find(
      (g) => g.kind === "oportunidade_sem_responsavel",
    );
    return { grupo, ids: (grupo?.items ?? []).map((i) => i.entityId) };
  }

  it("Gestor (e quem mais atribui) vê a oportunidade sem dono, com a ação de atribuir", async () => {
    for (const u of [gestor, executivo, admin]) {
      const { grupo, ids } = await idsSemResponsavel(u);
      expect(ids, u.email).toContain(semDono);
      expect(grupo?.bulkAction, u.email).toBe("atribuir_responsavel");
    }
  });

  it("Pré-vendas (não atribui, recorte próprio) não recebe a oportunidade sem dono", async () => {
    const { ids } = await idsSemResponsavel(preVendas);
    expect(ids).not.toContain(semDono);
  });
});
