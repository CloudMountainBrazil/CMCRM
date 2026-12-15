import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DbModule } from "../../src/db/db.module.js";
import { OpportunitiesModule } from "../../src/modules/opportunities/opportunities.module.js";
import { OpportunitiesService } from "../../src/modules/opportunities/opportunities.service.js";
import {
  assignProfileBySlug,
  assignUserToTeam,
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticPipelineStage,
} from "../helpers/test-db.js";

/**
 * CMCRM-F4 (QA F4, 10/11/2026) — mesmo padrao do F4-001 (tasks.service.ts, 8721a2bf):
 * `teams.manager_user_id` nao implica `users.team_id` apontar de volta para a propria equipe
 * gerenciada, entao uma oportunidade atribuida DIRETAMENTE ao gestor (nao a um subordinado)
 * nunca batia no recorte "equipe" de `OpportunitiesService.resolveScopeCondition`.
 */
describe("OpportunitiesService: gestor comercial ve oportunidade atribuida a si mesmo (CMCRM-F4)", () => {
  let org: SyntheticOrg;
  let companyId: string;
  let pipelineStage: SyntheticPipelineStage;
  let service: OpportunitiesService;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    org = await createSyntheticOrg("f4-opportunities-scope");
    companyId = await createSyntheticCompany(org, "Empresa F4 Opportunities Scope (teste)", {});
    pipelineStage = await createSyntheticPipelineStage(org);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        OpportunitiesModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = app.get(OpportunitiesService);
  }, 30000);

  afterAll(async () => {
    await app?.close();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("lista a oportunidade do proprio gestor e da equipe, nao a de equipe que ele nao gerencia", async () => {
    const gestor = await createSyntheticUser(org, "gestor-opp-f4@teste.cmcrm", "member");
    await assignProfileBySlug(org, gestor.id, "gestor-comercial");
    const vendedorDaEquipe = await createSyntheticUser(
      org,
      "vendedor-equipe-opp-f4@teste.cmcrm",
      "member",
    );
    const vendedorDeFora = await createSyntheticUser(
      org,
      "vendedor-fora-opp-f4@teste.cmcrm",
      "member",
    );

    // Reproduz a lacuna real: o gestor GERENCIA a equipe (`manager_user_id`), mas nunca foi
    // adicionado como MEMBRO dela (`users.team_id`) — igual `UsersTeamsService` deixa.
    const equipe = await createSyntheticTeam(org, "Equipe F4 Opportunities", gestor.id);
    await assignUserToTeam(vendedorDaEquipe.id, equipe);

    const idDoGestor = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Oportunidade do gestor",
    );
    const idDaEquipe = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Oportunidade da equipe",
    );
    const idDeFora = await createSyntheticOpportunity(
      org,
      companyId,
      pipelineStage,
      "Oportunidade de fora",
    );

    const db = getMigratorDb();
    await db
      .updateTable("opportunities")
      .set({ owner_user_id: gestor.id })
      .where("id", "=", idDoGestor)
      .execute();
    await db
      .updateTable("opportunities")
      .set({ owner_user_id: vendedorDaEquipe.id })
      .where("id", "=", idDaEquipe)
      .execute();
    await db
      .updateTable("opportunities")
      .set({ owner_user_id: vendedorDeFora.id })
      .where("id", "=", idDeFora)
      .execute();

    const lista = await service.list(tenantOf(org, gestor), gestor.email);
    const ids = lista.map((o) => o.id);
    expect(ids).toContain(idDoGestor);
    expect(ids).toContain(idDaEquipe);
    expect(ids).not.toContain(idDeFora);
  });
});
