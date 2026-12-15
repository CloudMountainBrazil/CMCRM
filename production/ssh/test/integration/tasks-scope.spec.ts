import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { DbModule } from "../../src/db/db.module.js";
import { JwtAuthGuard } from "../../src/modules/identity/infrastructure/jwt-auth.guard.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTask,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * CMCRM-F4-001 (QA F4, 10/11/2026, achado reaberto "alta"): `GET /api/tasks` devolvia `[]`
 * para um responsável de perfil `gestor-comercial` com uma tarefa atribuída DIRETAMENTE a
 * ele mesmo — mesmo o admin vendo a tarefa com aquele responsável. Causa real em
 * `TasksService.resolveScopeCondition`: a faixa "equipe" só olhava
 * `tasks.assignee_user_id in (select id from users where team_id in (equipes que ele
 * gerencia))`, e `teams.manager_user_id` não implica `users.team_id` apontar de volta para a
 * própria equipe (`UsersTeamsService` não cria esse vínculo automaticamente) — um gestor sem
 * `team_id` setado para a equipe que gerencia nunca aparecia nessa subconsulta, mesmo
 * atribuindo a tarefa a si mesmo.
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
      TasksModule,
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

describe("tasks: recorte de visibilidade do gestor comercial (Supertest)", () => {
  let org: SyntheticOrg;

  beforeAll(async () => {
    org = await createSyntheticOrg("fase-tasks-scope");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("list: gestor vê tarefa atribuída a ele mesmo e à sua equipe, não à equipe de outro (CMCRM-F4-001)", async () => {
    const gestor = await createSyntheticUser(org, "gestor-f4001@tasks.test", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    const vendedorDaEquipe = await createSyntheticUser(
      org,
      "vendedor-equipe-f4001@tasks.test",
      "member",
    );
    const vendedorDeFora = await createSyntheticUser(
      org,
      "vendedor-fora-f4001@tasks.test",
      "member",
    );
    // Reproduz a lacuna real: o gestor GERENCIA a equipe (`manager_user_id`), mas nunca foi
    // adicionado como MEMBRO dela (`users.team_id`) — exatamente como `UsersTeamsService`
    // deixa ao criar/editar uma equipe, sem vínculo automático entre as duas colunas.
    const equipe = await createSyntheticTeam(org, "Equipe F4-001", gestor.id);
    await assignUserToTeam(vendedorDaEquipe.id, equipe);

    const tarefaDoGestor = await createSyntheticTask(org, {
      title: "Tarefa atribuída ao próprio gestor",
      assigneeUserId: gestor.id,
      createdByUserId: gestor.id,
    });
    const tarefaDaEquipe = await createSyntheticTask(org, {
      title: "Tarefa da equipe do gestor",
      assigneeUserId: vendedorDaEquipe.id,
      createdByUserId: gestor.id,
    });
    const tarefaDeFora = await createSyntheticTask(org, {
      title: "Tarefa de equipe que o gestor não gerencia",
      assigneeUserId: vendedorDeFora.id,
      createdByUserId: vendedorDeFora.id,
    });

    const appGestor = await bootAppAs(gestor, org);
    try {
      const lista = await request(appGestor.getHttpServer())
        .get("/tasks")
        .set("Authorization", "Bearer fake-token")
        .expect(200);
      const ids = lista.body.map((t: { id: string }) => t.id);
      expect(ids).toContain(tarefaDoGestor);
      expect(ids).toContain(tarefaDaEquipe);
      expect(ids).not.toContain(tarefaDeFora);
    } finally {
      await appGestor.close();
    }
  });
});
