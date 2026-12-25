import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConfigModule } from "@nestjs/config";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { DbModule } from "../../src/db/db.module.js";
import { NotificationsModule } from "../../src/modules/notifications/notifications.module.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import { TasksModule } from "../../src/modules/tasks/tasks.module.js";
import { TasksService } from "../../src/modules/tasks/tasks.service.js";
import {
  closeTestDbConnections,
  createSyntheticCompany,
  createSyntheticOpportunity,
  createSyntheticOrg,
  createSyntheticPipelineStage,
  createSyntheticTask,
  createSyntheticUser,
  deleteSyntheticOrg,
  getMigratorDb,
  tenantOf,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

describe("arquivado não aparece em tarefas nem no sino", () => {
  let org: SyntheticOrg;
  let admin: SyntheticUser;
  let tarefas: TasksService;
  let sino: NotificationsService;
  let fechar: () => Promise<void>;
  let empresa: string;
  let negocio: string;

  beforeAll(async () => {
    org = await createSyntheticOrg("fora-arquivado");
    admin = await createSyntheticUser(org, "admin@fora-arquivado.test", "org_admin");
    const modulo = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        EventEmitterModule.forRoot(),
        DbModule,
        TasksModule,
        NotificationsModule,
      ],
    }).compile();
    await modulo.init();
    fechar = () => modulo.close();
    tarefas = modulo.get(TasksService);
    sino = modulo.get(NotificationsService);
    const etapa = await createSyntheticPipelineStage(org);
    empresa = await createSyntheticCompany(org, "Empresa que será arquivada");
    negocio = await createSyntheticOpportunity(org, empresa, etapa, "Negócio de teste");
  }, 30000);

  afterAll(async () => {
    await fechar?.();
    await deleteSyntheticOrg(org.id);
    await closeTestDbConnections();
  });

  it("a tarefa e o aviso somem quando a empresa é arquivada", async () => {
    await createSyntheticTask(org, {
      title: "Ligar",
      companyId: empresa,
      assigneeUserId: admin.id,
    });
    const db = getMigratorDb();
    await db
      .insertInto("notifications")
      .values({
        organization_id: org.id,
        user_id: admin.id,
        kind: "oportunidade_responsavel",
        title: "Você é o novo responsável",
        route: `/app/opportunities/${negocio}`,
      })
      .execute();
    const tenant = tenantOf(org, admin);
    expect(await tarefas.list(tenant, admin.email, {})).toHaveLength(1);
    expect(await sino.list(tenant, admin.email)).toHaveLength(1);

    await db
      .updateTable("companies")
      .set({ archived_at: new Date().toISOString() })
      .where("id", "=", empresa)
      .execute();
    expect(await tarefas.list(tenant, admin.email, {})).toHaveLength(0);
    expect(await sino.list(tenant, admin.email)).toHaveLength(0);
  });
});
