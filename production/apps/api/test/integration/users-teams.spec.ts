import { ConfigModule } from "@nestjs/config";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthModule } from "../../src/modules/auth/auth.module.js";
import { UsersTeamsModule } from "../../src/modules/users-teams/users-teams.module.js";
import { UsersTeamsService } from "../../src/modules/users-teams/users-teams.service.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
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

// `POST /auth/login` é público — sem override de guard nenhum, contra o banco de teste real.
// Serve só ao bloco de `redefinir-senha` abaixo: prova que a senha que chega até o produto (via
// `AuthService.definirSenha`, chamado por `redefinirSenha`) é a mesma com que a pessoa entra.
async function bootAuthApp(): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, AuthModule],
  }).compile();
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
  let authApp: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase01-users-teams");
    admin = await createSyntheticUser(org, "admin@users-teams.test", "org_admin");
    member = await createSyntheticUser(org, "member@users-teams.test", "member");
    adminApp = await bootAppAs(admin, org);
    memberApp = await bootAppAs(member, org);
    authApp = await bootAuthApp();
  });

  afterAll(async () => {
    await adminApp.close();
    await memberApp.close();
    await authApp.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("org_admin lista usuários reais da própria organização, projeção completa (caminho principal)", async () => {
    const res = await request(adminApp.getHttpServer())
      .get("/users?includeInactive=true")
      .expect(200);
    const emails = (res.body as Array<{ email: string }>).map((u) => u.email);
    expect(emails).toContain(admin.email);
    expect(emails).toContain(member.email);
  });

  it("GET /users sem includeInactive devolve projeção mínima (id, nome), sem e-mail nem role, para QUALQUER autenticado (CMCRM-019)", async () => {
    const resAdmin = await request(adminApp.getHttpServer()).get("/users").expect(200);
    const resMember = await request(memberApp.getHttpServer()).get("/users").expect(200);
    for (const res of [resAdmin, resMember]) {
      const rows = res.body as Array<Record<string, unknown>>;
      expect(rows.length).toBeGreaterThan(0);
      const names = rows.map((u) => u.name);
      // createSyntheticUser grava `name: email` — mesmo valor serve de nome e de e-mail.
      expect(names).toContain(admin.email);
      expect(names).toContain(member.email);
      for (const row of rows) {
        // teamId/teamName ficam (uso interno de analytics.service.ts, nao e o dado
        // sensivel apontado em CMCRM-019); e-mail/role/perfil e que nao podem vir.
        expect(Object.keys(row).sort()).toEqual(["id", "name", "teamId", "teamName"]);
        expect(row.email).toBeUndefined();
        expect(row.role).toBeUndefined();
        expect(row.permissionProfileSlug).toBeUndefined();
      }
    }
  });

  it("member (não org_admin) recebe 403 real ao pedir a listagem administrativa completa — includeInactive=true (CMCRM-019)", async () => {
    const res = await request(memberApp.getHttpServer())
      .get("/users?includeInactive=true")
      .expect(403);
    expect(res.body.message).toContain("Administrador");
  });

  it("org_admin convida um usuário e a resposta NÃO contém password_hash nem coluna interna de credencial (CMCRM-002)", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/users/invite")
      .send({
        name: "Convidado Seguro",
        email: "convidado-seguro@users-teams.test",
        permissionProfileSlug: "executivo-comercial",
      })
      .expect(201);

    // A afirmação central desta unidade: nenhuma coluna interna de credencial de `users`
    // (o `.returningAll()` trazia a linha inteira) aparece no corpo da resposta HTTP.
    expect(res.body.password_hash).toBeUndefined();
    expect(res.body.must_change_password).toBeUndefined();
    expect(res.body.password_changed_at).toBeUndefined();

    // E a resposta continua útil: a senha temporária (o único motivo de existir) está lá.
    expect(typeof res.body.temporaryPassword).toBe("string");
    expect(res.body.temporaryPassword.length).toBeGreaterThan(0);
    expect(res.body.email).toBe("convidado-seguro@users-teams.test");
  });

  it("PATCH /users/:id/assignment também não devolve password_hash — mesma classe do achado de segurança, outro ponto (CMCRM-002)", async () => {
    const res = await request(adminApp.getHttpServer())
      .patch(`/users/${member.id}/assignment`)
      .send({ teamId: null })
      .expect(200);

    expect(res.body.password_hash).toBeUndefined();
    expect(res.body.must_change_password).toBeUndefined();
    expect(res.body.password_changed_at).toBeUndefined();
    expect(res.body.id).toBe(member.id);
  });

  it("U-CRMB-23 (S1): PATCH /users/:id/assignment recusa teamId/permissionProfileId de OUTRA organização \u2014 RLS (migrations 0003/0036, force row level security) j\u00e1 torna o id invis\u00edvel fora do tenant, 400 em pt-BR, nunca 200", async () => {
    const otherOrg = await createSyntheticOrg("fase02-users-teams-cross-org");
    try {
      const otherMember = await createSyntheticUser(
        otherOrg,
        "outro-membro@users-teams.test",
        "member",
      );
      const otherTeamId = await createSyntheticTeam(
        otherOrg,
        "Equipe de Outra Organiza\u00e7\u00e3o",
      );
      const otherProfileRow = await getMigratorDb()
        .selectFrom("users")
        .select("permission_profile_id")
        .where("id", "=", otherMember.id)
        .executeTakeFirstOrThrow();
      const otherProfileId = otherProfileRow.permission_profile_id;
      if (!otherProfileId) {
        throw new Error("fixture: membro de outra organiza\u00e7\u00e3o sem perfil atribu\u00eddo");
      }

      const resTeam = await request(adminApp.getHttpServer())
        .patch(`/users/${member.id}/assignment`)
        .send({ teamId: otherTeamId })
        .expect(400);
      expect(resTeam.body.message).toMatch(/equipe inv\u00e1lida/i);

      const resProfile = await request(adminApp.getHttpServer())
        .patch(`/users/${member.id}/assignment`)
        .send({ permissionProfileId: otherProfileId })
        .expect(400);
      expect(resProfile.body.message).toMatch(/perfil de acesso inv\u00e1lido/i);

      // Confirma que nada vazou para o banco: member continua sem a equipe/perfil de outra org.
      const after = await getMigratorDb()
        .selectFrom("users")
        .select(["team_id", "permission_profile_id"])
        .where("id", "=", member.id)
        .executeTakeFirstOrThrow();
      expect(after.team_id).not.toBe(otherTeamId);
      expect(after.permission_profile_id).not.toBe(otherProfileId);
    } finally {
      await deleteSyntheticOrg(otherOrg.id);
    }
  });

  it("CMCRM-003: convidar e-mail JÁ CADASTRADO na mesma organização devolve 409 em pt-BR, nunca 500", async () => {
    const emailRepetido = "ja-convidado@users-teams.test";
    await request(adminApp.getHttpServer())
      .post("/users/invite")
      .send({
        name: "Primeiro Convite",
        email: emailRepetido,
        permissionProfileSlug: "executivo-comercial",
      })
      .expect(201);

    const res = await request(adminApp.getHttpServer())
      .post("/users/invite")
      .send({
        name: "Segundo Convite, Mesmo E-mail",
        email: emailRepetido,
        permissionProfileSlug: "executivo-comercial",
      })
      .expect(409);
    expect(res.body.message).toMatch(/já existe um usuário com este e-mail/i);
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

  describe("POST /users/:id/role — CMCRM-001, caminho que faltava para promover/rebaixar", () => {
    it("org_admin promove um member a org_admin, e o alvo passa a ter acesso de org_admin de verdade", async () => {
      const alvo = await createSyntheticUser(org, "promovido@users-teams.test", "member");
      const res = await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/role`)
        .send({ role: "org_admin" })
        .expect(201);
      expect(res.body.role).toBe("org_admin");

      // A promoção é real, não só um rótulo: o alvo agora passa o OrgAdminGuard de verdade.
      const alvoApp = await bootAppAs(alvo, org);
      try {
        const listaAdmin = await request(alvoApp.getHttpServer())
          .get("/users?includeInactive=true")
          .expect(200);
        expect(Array.isArray(listaAdmin.body)).toBe(true);
      } finally {
        await alvoApp.close();
      }
    });

    it("org_admin rebaixa outro org_admin a member (organização com mais de um admin)", async () => {
      const outroAdmin = await createSyntheticUser(
        org,
        "outro-admin@users-teams.test",
        "org_admin",
      );
      const res = await request(adminApp.getHttpServer())
        .post(`/users/${outroAdmin.id}/role`)
        .send({ role: "member" })
        .expect(201);
      expect(res.body.role).toBe("member");
    });

    it("member (não org_admin) recebe 403 real ao tentar alterar role — OrgAdminGuard", async () => {
      const alvo = await createSyntheticUser(org, "alvo-403@users-teams.test", "member");
      const res = await request(memberApp.getHttpServer())
        .post(`/users/${alvo.id}/role`)
        .send({ role: "org_admin" })
        .expect(403);
      expect(res.body.message).toContain("Administrador");
    });

    it("recusa rebaixar o ÚLTIMO org_admin ativo da organização (assertNotLastOrgAdmin, mesma regra de desativação)", async () => {
      const soloOrg = await createSyntheticOrg("fase02-users-teams-solo-admin-role");
      const soloAdmin = await createSyntheticUser(
        soloOrg,
        "solo-admin-role@users-teams.test",
        "org_admin",
      );
      try {
        const moduleRef = await Test.createTestingModule({
          imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, UsersTeamsModule],
        }).compile();
        const service = moduleRef.get(UsersTeamsService);
        await expect(
          service.setUserRole(
            { organizationId: soloOrg.id, userId: "outro-ator", actorUserId: "outro-ator" },
            soloAdmin.id,
            { role: "member" },
          ),
        ).rejects.toThrow(/administrador ativo/i);
      } finally {
        await deleteSyntheticOrg(soloOrg.id);
      }
    });

    it("duas rebaixas CONCORRENTES dos dois últimos org_admin não zeram a organização (ressalva de segurança, U-CRMA-01)", async () => {
      // Organização com EXATAMENTE 2 org_admin ativos: dispara setUserRole(member) para os
      // DOIS ao mesmo tempo (dois atores distintos, duas transações reais e concorrentes,
      // cada uma na sua própria conexão do pool). Antes do conserto, `assertNotLastOrgAdmin`
      // travava só a linha do OUTRO admin (`id != target.id`) — os dois conjuntos travados
      // eram DISJUNTOS (A trava B, B trava A), então as duas liam a outra como remanescente e
      // passavam juntas: a organização ficava com ZERO org_admin. Travando o AGREGADO (todos
      // os org_admin ativos, sem excluir o alvo), os dois conjuntos se sobrepõem — a segunda
      // transação bloqueia na mesma linha até a primeira comitar, e aí reavalia já sem o
      // primeiro alvo como org_admin: deve recusar.
      const raceOrg = await createSyntheticOrg("fase02-users-teams-race-ultimo-admin");
      const adminA = await createSyntheticUser(
        raceOrg,
        "race-admin-a@users-teams.test",
        "org_admin",
      );
      const adminB = await createSyntheticUser(
        raceOrg,
        "race-admin-b@users-teams.test",
        "org_admin",
      );
      try {
        const moduleRef = await Test.createTestingModule({
          imports: [ConfigModule.forRoot({ isGlobal: true }), DbModule, UsersTeamsModule],
        }).compile();
        const service = moduleRef.get(UsersTeamsService);

        const [resultA, resultB] = await Promise.allSettled([
          service.setUserRole(
            { organizationId: raceOrg.id, userId: "ator-a", actorUserId: "ator-a" },
            adminA.id,
            { role: "member" },
          ),
          service.setUserRole(
            { organizationId: raceOrg.id, userId: "ator-b", actorUserId: "ator-b" },
            adminB.id,
            { role: "member" },
          ),
        ]);

        const outcomes = [resultA, resultB];
        const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
        const rejected = outcomes.filter((o) => o.status === "rejected");

        // Exatamente uma das duas passa — a outra é recusada, nunca as duas juntas (que é o
        // defeito) e nunca as duas recusadas (que travaria toda rebaixa legítima).
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(
          /administrador ativo/i,
        );

        // E o estado final prova o aggregate lock, não só a mensagem: a organização nunca
        // ficou sem org_admin — sobrou exatamente 1. `getMigratorDb()` ignora RLS de propósito
        // (mesmo padrão de approvals.spec.ts): a asserção é sobre o dado gravado, não sobre o
        // caminho de leitura da aplicação, que já está coberto pelos testes de listagem acima.
        const remainingAdmins = await getMigratorDb()
          .selectFrom("users")
          .select("id")
          .where("organization_id", "=", raceOrg.id)
          .where("role", "=", "org_admin")
          .where("status", "in", ["ativo", "convite-pendente"])
          .execute();
        expect(remainingAdmins).toHaveLength(1);
      } finally {
        await deleteSyntheticOrg(raceOrg.id);
      }
    });
  });

  it("org_admin cria uma equipe real (POST /teams, caminho principal complementar)", async () => {
    const res = await request(adminApp.getHttpServer())
      .post("/teams")
      .send({ name: "Equipe de teste Fase 1" })
      .expect(201);
    expect(res.body.name).toBe("Equipe de teste Fase 1");
  });

  /**
   * Ordem do dono, 19/09/2026 (instalação de demonstração): quem administra precisa poder
   * ENTRAR com a senha inicial do usuário E o produto precisa exigir a troca no primeiro
   * acesso — as duas coisas juntas. `redefinirSenha` passou a aceitar `senhaNova` opcional.
   */
  describe("POST /users/:id/redefinir-senha — senha escolhida por quem administra", () => {
    it("sem corpo: sorteia a temporária, devolve no retorno e marca troca obrigatória (comportamento de sempre)", async () => {
      const alvo = await createSyntheticUser(org, "redefinir-sem-corpo@users-teams.test", "member");

      const res = await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/redefinir-senha`)
        .send({})
        .expect(201);
      expect(typeof res.body.temporaryPassword).toBe("string");
      expect(res.body.temporaryPassword.length).toBeGreaterThan(0);

      const login = await request(authApp.getHttpServer())
        .post("/auth/login")
        .send({ email: alvo.email, senha: res.body.temporaryPassword })
        .expect(200);
      expect(login.body.mustChangePassword).toBe(true);
    });

    it("com senha informada: NÃO devolve a senha no retorno, e o usuário entra com ela e recebe mustChangePassword: true", async () => {
      const alvo = await createSyntheticUser(org, "redefinir-com-senha@users-teams.test", "member");
      const senhaEscolhidaPeloAdmin = "SenhaDoAdmin#2026";

      const res = await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/redefinir-senha`)
        .send({ senhaNova: senhaEscolhidaPeloAdmin })
        .expect(201);
      // A afirmação central desta fase: a senha que o administrador escreveu não volta no
      // corpo da resposta — ele já a conhece, devolvê-la de novo só criaria superfície.
      expect(res.body.temporaryPassword).toBeUndefined();

      // A afirmação central do pedido do dono: entra com a senha informada, e o login diz que
      // a troca é obrigatória.
      const login = await request(authApp.getHttpServer())
        .post("/auth/login")
        .send({ email: alvo.email, senha: senhaEscolhidaPeloAdmin })
        .expect(200);
      expect(login.body.mustChangePassword).toBe(true);
    });

    it("com senha que viola a política: recusa com a mensagem da política, e a senha antiga continua valendo", async () => {
      const alvo = await createSyntheticUser(
        org,
        "redefinir-viola-politica@users-teams.test",
        "member",
      );
      const senhaAntiga = "SenhaAntigaValida#1";
      await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/redefinir-senha`)
        .send({ senhaNova: senhaAntiga })
        .expect(201);

      const res = await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/redefinir-senha`)
        .send({ senhaNova: "abc" })
        .expect(400);
      expect(res.body.message).toContain("A senha não cumpre a política");

      // A senha antiga continua valendo: a violação recusou ANTES de gravar qualquer coisa.
      const login = await request(authApp.getHttpServer())
        .post("/auth/login")
        .send({ email: alvo.email, senha: senhaAntiga })
        .expect(200);
      expect(login.body.mustChangePassword).toBe(true);
    });

    it("usuário desativado: continua recusando, com senha informada ou não", async () => {
      const alvo = await createSyntheticUser(
        org,
        "redefinir-desativado@users-teams.test",
        "member",
      );
      await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/deactivate`)
        .send({})
        .expect(201);

      const res = await request(adminApp.getHttpServer())
        .post(`/users/${alvo.id}/redefinir-senha`)
        .send({ senhaNova: "SenhaQualquer#2026" })
        .expect(400);
      expect(res.body.message).toContain("desativado");
    });
  });
});
