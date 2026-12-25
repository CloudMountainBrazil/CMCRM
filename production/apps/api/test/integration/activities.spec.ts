import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ActivitiesModule } from "../../src/modules/activities/activities.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPerson,
  createSyntheticPipelineStage,
  getMigratorDb,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Módulo `activities` (356 linhas, 3 arquivos) sem nenhuma cobertura até esta suíte — ordem
 * do dono de 19/09/2026. Teste de INTEGRAÇÃO real (Supertest, mesmo padrão de
 * `approvals.spec.ts`/`audit-trail.spec.ts`): sobe `ActivitiesModule` de verdade, com os
 * módulos DONOS que ele consulta para validar vínculo cross-módulo (`CompaniesModule`/
 * `OpportunitiesModule`/`PeopleModule`) reais — só `JwtAuthGuard` é mockado, a fronteira de
 * autenticação. O que importa aqui não é só CRUD: é o recorte de visibilidade por perfil
 * (`resolveScopeCondition`) e a validação de posse cross-módulo por SERVIÇO, nunca por
 * SELECT direto (doc 10 §2 item 3).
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
      ActivitiesModule,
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

describe("activities: timeline real, vínculo cross-módulo e recorte por perfil (Supertest)", () => {
  let org: SyntheticOrg;
  let otherOrg: SyntheticOrg;
  let admin: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let companyId: string;
  let opportunityId: string;
  let personId: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase-activities");
    otherOrg = await createSyntheticOrg("fase-activities-other");
    admin = await createSyntheticUser(org, "admin@activities.test", "org_admin");
    adminApp = await bootAppAs(admin, org);

    const pipelineStage = await createSyntheticPipelineStage(org);
    companyId = await createSyntheticCompany(org, "Empresa Activities");
    opportunityId = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Opp Activities",
    );
    personId = await createSyntheticPerson(org, "Pessoa Activities");
  });

  afterAll(async () => {
    await adminApp.close();
    await deleteSyntheticOrg(org.id);
    await deleteSyntheticOrg(otherOrg.id);
    await closeTestDbConnections();
  });

  it("create: registra atividade real vinculada a empresa/oportunidade/pessoa reais", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({
        kind: "reuniao",
        subject: "Reunião de descoberta",
        notes: "Cliente confirmou orçamento",
        companyId,
        opportunityId,
        personId,
      })
      .expect(201);

    expect(res.body.kind).toBe("reuniao");
    expect(res.body.subject).toBe("Reunião de descoberta");
    expect(res.body.companyId).toBe(companyId);
    expect(res.body.companyName).toBe("Empresa Activities");
    expect(res.body.opportunityId).toBe(opportunityId);
    expect(res.body.opportunityName).toBe("Opp Activities");
    expect(res.body.personId).toBe(personId);
    expect(res.body.personName).toBe("Pessoa Activities");
    expect(res.body.createdByUserId).toBe(admin.id);
  });

  it("atividade registrada na oportunidade conta como contato na hora", async () => {
    const db = getMigratorDb();
    const antigo = new Date(Date.now() - 17 * 86_400_000).toISOString();
    await db
      .updateTable("opportunities")
      .set({ last_contact_at: antigo })
      .where("id", "=", opportunityId)
      .execute();
    const lido = async () =>
      new Date(
        (
          await db
            .selectFrom("opportunities")
            .select("last_contact_at")
            .where("id", "=", opportunityId)
            .executeTakeFirstOrThrow()
        ).last_contact_at,
      ).getTime();

    await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({ kind: "ligacao", subject: "Ligação de hoje", opportunityId })
      .expect(201);
    const depois = await lido();
    expect(Date.now() - depois).toBeLessThan(60_000);

    // Registro retroativo não apaga o contato mais recente.
    await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({ kind: "email", subject: "E-mail antigo", opportunityId, occurredAt: antigo })
      .expect(201);
    expect(await lido()).toBe(depois);
  });

  it("create: empresa inválida é recusada com 400 real, sem inserir nada (posse validada pelo serviço dono)", async () => {
    const before = await request(adminApp.getHttpServer())
      .get("/activities")
      .query({ companyId: "00000000-0000-0000-0000-000000000000" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(before.body).toHaveLength(0);

    const rejected = await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({
        kind: "nota",
        subject: "Não deve entrar",
        companyId: "00000000-0000-0000-0000-000000000000",
      })
      .expect(400);
    expect(rejected.body.message).toMatch(/empresa inválida/);

    const after = await request(adminApp.getHttpServer())
      .get("/activities")
      .query({ companyId: "00000000-0000-0000-0000-000000000000" })
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(after.body).toHaveLength(0);
  });

  it("list: filtra por companyId real e ordena por occurred_at desc", async () => {
    const older = await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({
        kind: "ligacao",
        subject: "Contato mais antigo",
        companyId,
        occurredAt: "2026-01-01T10:00:00.000Z",
      })
      .expect(201);
    const newer = await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({
        kind: "email",
        subject: "Contato mais recente",
        companyId,
        occurredAt: "2026-02-01T10:00:00.000Z",
      })
      .expect(201);

    const res = await request(adminApp.getHttpServer())
      .get("/activities")
      .query({ companyId })
      .set("Authorization", "Bearer fake-token")
      .expect(200);

    const ids = res.body.map((a: { id: string }) => a.id);
    expect(ids.indexOf(newer.body.id)).toBeLessThan(ids.indexOf(older.body.id));
  });

  it("list/findById: recorte de pré-vendas só alcança as atividades que ele mesmo registrou", async () => {
    const preVendasA = await createSyntheticUser(org, "pre-vendas-a@activities.test", "member");
    await assignProfileBySlug(org, preVendasA.id, "pre-vendas");
    const preVendasB = await createSyntheticUser(org, "pre-vendas-b@activities.test", "member");
    await assignProfileBySlug(org, preVendasB.id, "pre-vendas");
    const appA = await bootAppAs(preVendasA, org);
    const appB = await bootAppAs(preVendasB, org);

    try {
      const createdByA = await request(appA.getHttpServer())
        .post("/activities")
        .set("Authorization", "Bearer fake-token")
        .send({ kind: "nota", subject: "Nota do pré-vendas A" })
        .expect(201);

      const listB = await request(appB.getHttpServer())
        .get("/activities")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      expect(listB.body.some((a: { id: string }) => a.id === createdByA.body.id)).toBe(false);

      const negado = await request(appB.getHttpServer())
        .get(`/activities/${createdByA.body.id}`)
        .set("Authorization", "Bearer fake-token")
        .expect(404);
      expect(negado.body.message).toMatch(/atividade não encontrada/);

      const listA = await request(appA.getHttpServer())
        .get("/activities")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      expect(listA.body.some((a: { id: string }) => a.id === createdByA.body.id)).toBe(true);
    } finally {
      await appA.close();
      await appB.close();
    }
  });

  it("list: recorte de gestor comercial alcança a própria equipe, não a organização inteira", async () => {
    const gestor = await createSyntheticUser(org, "gestor@activities.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    const vendedorDaEquipe = await createSyntheticUser(
      org,
      "vendedor-equipe@activities.test",
      "member",
    );
    const vendedorDeFora = await createSyntheticUser(
      org,
      "vendedor-fora@activities.test",
      "member",
    );
    const equipe = await createSyntheticTeam(org, "Equipe Activities", gestor.id);
    await assignUserToTeam(vendedorDaEquipe.id, equipe);

    const appVendedorDaEquipe = await bootAppAs(vendedorDaEquipe, org);
    const appVendedorDeFora = await bootAppAs(vendedorDeFora, org);
    const appGestor = await bootAppAs(gestor, org);

    try {
      const daEquipe = await request(appVendedorDaEquipe.getHttpServer())
        .post("/activities")
        .set("Authorization", "Bearer fake-token")
        .send({ kind: "nota", subject: "Nota do vendedor da equipe" })
        .expect(201);
      const deFora = await request(appVendedorDeFora.getHttpServer())
        .post("/activities")
        .set("Authorization", "Bearer fake-token")
        .send({ kind: "nota", subject: "Nota do vendedor de fora" })
        .expect(201);

      const listGestor = await request(appGestor.getHttpServer())
        .get("/activities")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      const idsGestor = listGestor.body.map((a: { id: string }) => a.id);
      expect(idsGestor).toContain(daEquipe.body.id);
      expect(idsGestor).not.toContain(deFora.body.id);
    } finally {
      await appVendedorDaEquipe.close();
      await appVendedorDeFora.close();
      await appGestor.close();
    }
  });

  it("findById: atividade de outra organização é 404 real, nunca vaza (isolamento cross-tenant)", async () => {
    const otherAdmin = await createSyntheticUser(
      otherOrg,
      "admin@activities-other.test",
      "org_admin",
    );
    const otherApp = await bootAppAs(otherAdmin, otherOrg);
    try {
      const created = await request(adminApp.getHttpServer())
        .post("/activities")
        .set("Authorization", "Bearer fake-token")
        .send({ kind: "nota", subject: "Atividade do tenant A" })
        .expect(201);

      const res = await request(otherApp.getHttpServer())
        .get(`/activities/${created.body.id}`)
        .set("Authorization", "Bearer fake-token")
        .expect(404);
      expect(res.body.message).toMatch(/não encontrada/);
    } finally {
      await otherApp.close();
    }
  });

  it("update: edita subject real e o vínculo com pessoa, refletido no findById", async () => {
    const created = await request(adminApp.getHttpServer())
      .post("/activities")
      .set("Authorization", "Bearer fake-token")
      .send({ kind: "nota", subject: "Assunto original" })
      .expect(201);

    await request(adminApp.getHttpServer())
      .patch(`/activities/${created.body.id}`)
      .set("Authorization", "Bearer fake-token")
      .send({ subject: "Assunto editado", personId })
      .expect(200);

    const res = await request(adminApp.getHttpServer())
      .get(`/activities/${created.body.id}`)
      .set("Authorization", "Bearer fake-token")
      .expect(200);
    expect(res.body.subject).toBe("Assunto editado");
    expect(res.body.personId).toBe(personId);
    expect(res.body.personName).toBe("Pessoa Activities");
  });

  it("update: atividade fora do escopo do pré-vendas é 404 real, edição não passa por SELECT sem recorte", async () => {
    const preVendasC = await createSyntheticUser(org, "pre-vendas-c@activities.test", "member");
    await assignProfileBySlug(org, preVendasC.id, "pre-vendas");
    const appC = await bootAppAs(preVendasC, org);
    try {
      const createdByAdmin = await request(adminApp.getHttpServer())
        .post("/activities")
        .set("Authorization", "Bearer fake-token")
        .send({ kind: "nota", subject: "Atividade do admin" })
        .expect(201);

      const negado = await request(appC.getHttpServer())
        .patch(`/activities/${createdByAdmin.body.id}`)
        .set("Authorization", "Bearer fake-token")
        .send({ subject: "Tentativa de edição fora do escopo" })
        .expect(404);
      expect(negado.body.message).toMatch(/atividade não encontrada/);
    } finally {
      await appC.close();
    }
  });
});
