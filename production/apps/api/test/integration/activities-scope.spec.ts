import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { ActivitiesModule } from "../../src/modules/activities/activities.module.js";
import { ActivitiesService } from "../../src/modules/activities/activities.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/**
 * CMCRM-F4 (QA F4, 10/11/2026) — mesmo padrao do F4-001 (tasks.service.ts, 8721a2bf):
 * `teams.manager_user_id` nao implica `users.team_id` apontar de volta para a propria equipe
 * gerenciada, entao uma atividade registrada DIRETAMENTE pelo gestor (nao por um subordinado)
 * nunca batia no recorte "equipe" de `ActivitiesService.resolveScopeCondition`.
 */
describe("ActivitiesService: gestor comercial ve atividade registrada por si mesmo (CMCRM-F4)", () => {
  let org: SyntheticOrg;
  let service: ActivitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("f4-activities-scope");

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        ActivitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(ActivitiesService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("lista a atividade do proprio gestor e da equipe, nao a de equipe que ele nao gerencia", async () => {
    const gestor = await createSyntheticUser(org, "gestor-activities-f4@teste.cmcrm", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    const vendedorDaEquipe = await createSyntheticUser(
      org,
      "vendedor-equipe-activities-f4@teste.cmcrm",
      "member",
    );
    const vendedorDeFora = await createSyntheticUser(
      org,
      "vendedor-fora-activities-f4@teste.cmcrm",
      "member",
    );

    // Reproduz a lacuna real: o gestor GERENCIA a equipe (`manager_user_id`), mas nunca foi
    // adicionado como MEMBRO dela (`users.team_id`) — igual `UsersTeamsService` deixa.
    const equipe = await createSyntheticTeam(org, "Equipe F4 Activities", gestor.id);
    await assignUserToTeam(vendedorDaEquipe.id, equipe);

    const db = getMigratorDb();
    const inserirAtividade = async (createdByUserId: string, subject: string) => {
      const row = await db
        .insertInto("activities")
        .values({
          organization_id: org.id,
          kind: "note",
          subject,
          occurred_at: new Date().toISOString(),
          created_by_user_id: createdByUserId,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();
      return row.id;
    };

    const idDoGestor = await inserirAtividade(gestor.id, "Atividade do gestor");
    const idDaEquipe = await inserirAtividade(vendedorDaEquipe.id, "Atividade da equipe");
    const idDeFora = await inserirAtividade(vendedorDeFora.id, "Atividade de fora");

    const lista = await service.list(tenantOf(org, gestor), gestor.email, {});
    const ids = lista.map((a) => a.id);
    expect(ids).toContain(idDoGestor);
    expect(ids).toContain(idDaEquipe);
    expect(ids).not.toContain(idDeFora);
  });
});
