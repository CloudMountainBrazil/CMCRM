import { afterAll, describe, expect, it } from "vitest";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  assignProfileBySlug,
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
} from "../helpers/test-db.js";

/**
 * doc 14 Fase 7 — `PATCH /tasks/bulk`. `bulkAction` não chama `this.companies`/
 * `this.opportunities`/`this.people`/`this.aiRuns` (só usados por `create`/`update`), então o
 * teste passa `null` para essas 4 dependências — atalho de teste deliberado e seguro,
 * documentado aqui, não um mock do que está sendo testado.
 */
describe("TasksService.bulkAction — escopo real, id fora do escopo (doc 14 Fase 7)", () => {
  afterAll(async () => {
    await closeTestDbConnections();
  });

  it("aplica a ação só nas tarefas dentro do escopo do viewer; id fora do escopo é ignorado e reportado em 'skipped'", async () => {
    const org = await createSyntheticOrg("fase07-bulk-tasks");
    const admin = await createSyntheticUser(org, "admin@fase07-bulk.test", "org_admin");
    const presalesUser = await createSyntheticUser(org, "presales@fase07-bulk.test", "member");
    await assignProfileBySlug(org, presalesUser.id, "pre-vendas");

    const myTaskId = await createSyntheticTask(org, {
      title: "Minha tarefa",
      assigneeUserId: presalesUser.id,
    });
    const othersTaskId = await createSyntheticTask(org, {
      title: "Tarefa de outro dono",
      assigneeUserId: admin.id,
      createdByUserId: admin.id,
    });

    const tasks = new TasksService(
      getAppDb(),
      null as never,
      null as never,
      null as never,
      null as never,
    );

    const result = await tasks.bulkAction(tenantOf(org, presalesUser), presalesUser.email, {
      ids: [myTaskId, othersTaskId],
      action: "complete",
    });

    expect(result.updated).toBe(1);
    expect(result.skipped).toEqual([othersTaskId]);

    const myTaskAfter = await tasks.findById(tenantOf(org, admin), admin.email, myTaskId);
    const othersTaskAfter = await tasks.findById(tenantOf(org, admin), admin.email, othersTaskId);
    expect(myTaskAfter.status).toBe("concluida");
    expect(othersTaskAfter.status).not.toBe("concluida"); // fora do escopo do presales, nunca tocada

    await deleteSyntheticOrg(org.id);
  });

  it("reatribui responsável em massa, dentro do escopo", async () => {
    const org = await createSyntheticOrg("fase07-bulk-reassign");
    const admin = await createSyntheticUser(org, "admin@fase07-bulk-reassign.test", "org_admin");
    const newAssignee = await createSyntheticUser(org, "novo@fase07-bulk-reassign.test", "member");
    const taskId = await createSyntheticTask(org, { title: "Tarefa a reatribuir" });

    const tasks = new TasksService(
      getAppDb(),
      null as never,
      null as never,
      null as never,
      null as never,
    );
    const result = await tasks.bulkAction(tenantOf(org, admin), admin.email, {
      ids: [taskId],
      action: "reassign",
      assigneeUserId: newAssignee.id,
    });

    expect(result.updated).toBe(1);
    const after = await tasks.findById(tenantOf(org, admin), admin.email, taskId);
    expect(after.assigneeUserId).toBe(newAssignee.id);

    await deleteSyntheticOrg(org.id);
  });

  it("recusa 'reassign' sem assigneeUserId e 'set-priority' sem priority", async () => {
    const org = await createSyntheticOrg("fase07-bulk-validation");
    const admin = await createSyntheticUser(org, "admin@fase07-bulk-validation.test", "org_admin");
    const taskId = await createSyntheticTask(org, { title: "Tarefa" });
    const tasks = new TasksService(
      getAppDb(),
      null as never,
      null as never,
      null as never,
      null as never,
    );

    await expect(
      tasks.bulkAction(tenantOf(org, admin), admin.email, { ids: [taskId], action: "reassign" }),
    ).rejects.toThrow();
    await expect(
      tasks.bulkAction(tenantOf(org, admin), admin.email, {
        ids: [taskId],
        action: "set-priority",
      }),
    ).rejects.toThrow();

    await deleteSyntheticOrg(org.id);
  });
});
