import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * Doc 18 §2 Fase 1, item 1 — `users-teams` era um dos 4 módulos sem NENHUM teste de
 * integração (papéis/convite/e-mail mestre — fronteira de autorização do backend). Mesmo
 * padrão de `approvals.spec.ts`: sobe `UsersTeamsModule` + `DbModule` reais via Supertest,
 * só `JwtAuthGuard` sobrescrito (fronteira de autenticação — verificar JWT contra Keycloak de
 * verdade está fora do escopo deste teste). `OrgAdminGuard` roda de VERDADE, contra o banco
 * de teste real (consulta `users.role` pelo e-mail do token).
 *
 * `KeycloakAdminService` nunca é sobrescrito nem chamado nestes testes: todo caminho coberto
 * aqui (convidar sem permissão, autodesativação, último admin) é rejeitado pelo guard ou pela
 * regra de negócio ANTES de `UsersTeamsService` tocar o Keycloak (`OrgAdminGuard` roda antes
 * do handler; `assertNotSelf`/`precheckNotLastOrgAdmin` rodam antes de `this.keycloakAdmin.*`
 * em `deactivateUser`) — nenhuma chamada de rede real acontece, e nenhuma precisou ser
 * fingida para provar isso.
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
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, UsersTeamsModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(overrideAuthAs(user, org))
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

describe("users-teams: autorização e regras de negócio reais (Supertest)", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let member: SyntheticUser;
  let adminApp: NestFastifyApplication;
  let memberApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase01-users-teams");
    admin = await createSyntheticUser(org, "admin@users-teams.test", "org_admin");
    member = await createSyntheticUser(org, "member@users-teams.test", "member");
    adminApp = await bootAppAs(admin, org);
    memberApp = await bootAppAs(member, org);
  });

  afterAll(async () => {
    await adminApp.close();
    await memberApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("org_admin lista usuários reais da própria organização (caminho principal)", async () => {
    const res = await request(adminApp.getHttpServer()).get("/users").expect(200);
    const emails = (res.body as Array<{ email: string }>).map((u) => u.email);
    expect(emails).toContain(admin.email);
    expect(emails).toContain(member.email);
  });

  it("member (não org_admin) recebe 403 real ao tentar convidar — OrgAdminGuard, nunca esconder botão", async () => {
    const res = await request(memberApp.getHttpServer())
      .post("/users/invite")
      .send({
        name: "Novo Usuário",
        email: "novo@users-teams.test",
        permissionProfileSlug: "vendedor",
      })
      .expect(403);
    expect(res.body.message).toContain("Administrador");
  });

  it("member edita o PRÓPRIO perfil sem precisar de org_admin (fronteira deliberadamente mais solta)", async () => {
    const res = await request(memberApp.getHttpServer())
      .patch("/users/me")
      .send({ phone: "+55 11 90000-0000" })
      .expect(200);
    expect(res.body.phone).toBe("+55 11 90000-0000");
  });

  it("org_admin não pode autodesativar (assertNotSelf, regra real antes de tocar Keycloak)", async () => {
    const res = await request(adminApp.getHttpServer())
      .post(`/users/${admin.id}/deactivate`)
      .send({})
      .expect(400);
    expect(res.body.message).toContain("desativar");
  });

  it("não desativa o ÚLTIMO org_admin ativo da organização (regra real, sem tocar Keycloak)", async () => {
    // Organização própria: precisa ter EXATAMENTE 1 org_admin ativo para o caminho de "último
    // admin" disparar. `assertNotSelf` (já provado acima via HTTP) sempre roda primeiro — para
    // exercitar `precheckNotLastOrgAdmin` isolado, chama o serviço direto com um `actorUserId`
    // que não é o alvo (real integração: DB/RLS/transação reais, só sem o round-trip HTTP que
    // o teste anterior já cobre para a fronteira de guard).
    const soloOrg = await createSyntheticOrg("fase01-users-teams-solo-admin");
    const soloAdmin = await createSyntheticUser(
      soloOrg,
      "solo-admin@users-teams.test",
      "org_admin",
    );
    try {
      const moduleRef = await Test.createTestingModule({
        imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, UsersTeamsModule],
      }).compile();
      const service = moduleRef.get(UsersTeamsService);
      await expect(
        service.deactivateUser(
          { organizationId: soloOrg.id, userId: "outro-ator", actorUserId: "outro-ator" },
          soloAdmin.id,
          {},
        ),
      ).rejects.toThrow(/administrador ativo/i);
    } finally {
      await deleteSyntheticOrg(soloOrg.id);
    }
  });

  it("org_admin cria uma equipe real (POST /teams, caminho principal complementar)", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/teams")
      .send({ name: "Equipe de teste Fase 1" })
      .expect(201);
    expect(res.body.name).toBe("Equipe de teste Fase 1");
  });
});
