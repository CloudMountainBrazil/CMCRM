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
 * CRM-RES-B (R2): "Arquivar proposta" é ação de gestão (Administrador, Gestor, Diretor), vale em
 * qualquer estado — inclusive ENVIADA, que não se edita —, tira a proposta das listas padrão e
 * deixa o conteúdo, o valor da oportunidade e a auditoria intactos. Executivo: 403.
 */
function bootAs(user: SyntheticUser, org: SyntheticOrg) {
  return async (): Promise<NestFastifyApplication> => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ProposalsModule,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.tenantContext = { organizationId: org.id, userId: user.id, actorUserId: user.id };
          req.authClaims = { email: user.email, sub: user.id };
          return true;
        },
      })
      .compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    return app;
  };
}

describe("CRM-RES-B R2: arquivar proposta (gestão)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let gestor: SyntheticUser;
  let executivo: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let gestorApp: NestFastifyApplication;
  let execApp: NestFastifyApplication;
  const AUTH = "Bearer fake-token";

  beforeAll(async () => {
    org = await createSyntheticOrg("crm-res-b-arquivar");
    admin = await createSyntheticUser(org, "admin@crm-res-b.test", "org_admin");
    gestor = await createSyntheticUser(org, "gestor@crm-res-b.test");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    executivo = await createSyntheticUser(org, "exec@crm-res-b.test");
    await assignProfileBySlug(org, executivo.id, "executivo-comercial");
    adminApp = await bootAs(admin, org)();
    gestorApp = await bootAs(gestor, org)();
    execApp = await bootAs(executivo, org)();
  });

  afterAll(async () => {
    await adminApp.close();
    await gestorApp.close();
    await execApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  async function enviada(nome: string, dono: SyntheticUser = admin) {
    const stage = await createSyntheticPipelineStage(org);
    const companyId = await createSyntheticCompany(org, `Empresa ${nome}`);
    const opportunityId = await createSyntheticOpportunity(org, companyId, stage, `Opp ${nome}`);
    await getMigratorDb()
      .updateTable("opportunities")
      .set({ owner_user_id: dono.id })
      .where("id", "=", opportunityId)
      .execute();
    const proposal = await createSyntheticProposal(org, opportunityId, [
      { description: "Licença [HML] teste", unitPrice: 1000, discountPercent: 0 },
    ]);
    await getMigratorDb()
      .updateTable("proposals")
      .set({ status: "enviada", conditions: "texto de teste [HML]" })
      .where("id", "=", proposal.id)
      .execute();
    return { id: proposal.id, opportunityId };
  }

  const ids = (body: Array<{ id: string }>) => body.map((p) => p.id);

  it("gestão arquiva proposta ENVIADA: some da lista padrão e do painel, conteúdo intacto, auditoria registra", async () => {
    const p = await enviada("gestao", gestor);
    const opp = () =>
      getMigratorDb()
        .selectFrom("opportunities")
        .select(["value", "latest_proposal_summary as resumo"])
        .where("id", "=", p.opportunityId)
        .executeTakeFirstOrThrow();
    const antes = await opp();

    const res = await request(gestorApp.getHttpServer())
      .post(`/proposals/${p.id}/archive`)
      .set("Authorization", AUTH)
      .expect(201);
    expect(res.body.archivedAt).toBeTruthy();

    const painel = await request(gestorApp.getHttpServer())
      .get(`/proposals?opportunityId=${p.opportunityId}`)
      .set("Authorization", AUTH)
      .expect(200);
    expect(ids(painel.body)).not.toContain(p.id);
    const global = await request(adminApp.getHttpServer())
      .get("/proposals")
      .set("Authorization", AUTH)
      .expect(200);
    expect(ids(global.body)).not.toContain(p.id);

    // filtro "Mostrar arquivadas"
    const com = await request(adminApp.getHttpServer())
      .get("/proposals?includeArchived=true")
      .set("Authorization", AUTH)
      .expect(200);
    expect(ids(com.body)).toContain(p.id);

    // conteúdo, status, itens e oportunidade intactos
    const linha = await getMigratorDb()
      .selectFrom("proposals")
      .select(["status", "conditions", "total_value as total"])
      .where("id", "=", p.id)
      .executeTakeFirstOrThrow();
    expect(linha.status).toBe("enviada");
    expect(linha.conditions).toBe("texto de teste [HML]");
    expect(Number(linha.total)).toBe(1000);
    expect(await opp()).toEqual(antes);
    const itens = await getMigratorDb()
      .selectFrom("proposal_items")
      .select("id")
      .where("proposal_id", "=", p.id)
      .execute();
    expect(itens).toHaveLength(1);

    // auditoria registra a mudança (trigger genérico de `proposals`)
    const audit = await getMigratorDb()
      .selectFrom("audit_log")
      .select("changes")
      .where("entity_table", "=", "proposals")
      .where("entity_id", "=", p.id)
      .execute();
    expect(JSON.stringify(audit)).toContain("archived_at");
  });

  it("Executivo não arquiva: 403 e a proposta segue na lista (rota e PATCH)", async () => {
    const p = await enviada("exec", executivo);
    await request(execApp.getHttpServer())
      .post(`/proposals/${p.id}/archive`)
      .set("Authorization", AUTH)
      .expect(403);
    await request(execApp.getHttpServer())
      .patch(`/proposals/${p.id}`)
      .set("Authorization", AUTH)
      .send({ archived: true })
      .expect(403);
    const row = await getMigratorDb()
      .selectFrom("proposals")
      .select("archived_at")
      .where("id", "=", p.id)
      .executeTakeFirstOrThrow();
    expect(row.archived_at).toBeNull();
  });

  it("proposta entregue pelo Pre-Sales também arquiva, e arquivar de novo é idempotente", async () => {
    const p = await enviada("presales");
    await getMigratorDb()
      .updateTable("proposals")
      .set({ origin: "presales" } as never)
      .where("id", "=", p.id)
      .execute();
    await request(adminApp.getHttpServer())
      .post(`/proposals/${p.id}/archive`)
      .set("Authorization", AUTH)
      .expect(201);
    await request(adminApp.getHttpServer())
      .post(`/proposals/${p.id}/archive`)
      .set("Authorization", AUTH)
      .expect(201);
    const row = await getMigratorDb()
      .selectFrom("proposals")
      .select("archived_at")
      .where("id", "=", p.id)
      .executeTakeFirstOrThrow();
    expect(row.archived_at).not.toBeNull();
  });
});
