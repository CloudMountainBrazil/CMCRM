import { withTenant } from "db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveTaskRowCondition } from "../../src/modules/permissions/task-scope.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTeam,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  type SyntheticOrg,
} from "../helpers/test-db.js";

/** `task-scope.ts` é cópia do recorte de `TasksService`: este teste impede que se separem. */
describe("paridade do recorte de tarefas", () => {
  let org: SyntheticOrg;

  beforeAll(async () => {
    org = await createSyntheticOrg("intel-paridade");
  });

  afterAll(async () => {
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("mesma condição para cada perfil", async () => {
    const service = new TasksService(
      getAppDb(),
      null as never,
      null as never,
      null as never,
      null as never,
    );
    const compile = (condition: unknown) =>
      condition === null
        ? null
        : JSON.stringify(
            getAppDb()
              .selectFrom("tasks")
              .select("id")
              .where(condition as never)
              .compile(),
            ["sql", "parameters"],
          );
    const slugs = [
      "executivo-comercial",
      "visualizador",
      "gestor-comercial",
      "pre-vendas",
      "diretor-comercial",
    ];
    for (const slug of [...slugs, "gestor-com-equipe", "administrador"]) {
      const role = slug === "administrador" ? "org_admin" : "member";
      const user = await createSyntheticUser(org, `${slug}@paridade.cmcrm`, role);
      if (slugs.includes(slug)) await assignProfileBySlug(org, user.id, slug);
      if (slug === "gestor-com-equipe") {
        await assignProfileBySlug(org, user.id, "gestor-comercial");
        await createSyntheticTeam(org, "Equipe Paridade", user.id);
      }
      await withTenant(getAppDb(), tenantOf(org), async (trx) => {
        expect(compile(await resolveTaskRowCondition(trx, user.email)), slug).toBe(
          compile(await service.resolveTaskScopeCondition(trx, user.email)),
        );
      });
    }
  });
});
