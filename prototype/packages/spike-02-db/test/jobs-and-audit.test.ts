import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appDb, createTestTenant, dropTestTenant, insertCompany, type TestTenant } from "./setup.js";
import { withTenant } from "../src/tenant-context.js";
import { runReconciliationJob } from "../src/jobs/reconciliation-job.js";

describe("RLS fora de contexto HTTP (job de sistema) + auditoria de negócio", () => {
  let tenantA: TestTenant;
  let tenantB: TestTenant;
  let companyId: string;

  beforeAll(async () => {
    tenantA = await createTestTenant("job-tenant-a");
    tenantB = await createTestTenant("job-tenant-b");
    companyId = (await insertCompany(tenantA, { name: "Empresa do Job", pipeline_value: "1000.00" })).id;
    await insertCompany(tenantB, { name: "Empresa que o job de A não pode tocar" });
  });

  afterAll(async () => {
    await dropTestTenant(tenantA.organizationId);
    await dropTestTenant(tenantB.organizationId);
  });

  it("job sem usuário logado só toca dados do tenant que ele recebeu, mesmo sem sessão HTTP", async () => {
    const processed = await runReconciliationJob(appDb, tenantA.organizationId);
    expect(processed).toBe(1);

    const auditRows = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx
        .selectFrom("audit_log")
        .selectAll()
        .where("entity_id", "=", companyId)
        .where("action", "=", "update")
        .execute(),
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actor_user_id).toBeNull(); // ator de sistema, não usuário logado
  });

  it("auditoria registra INSERT/UPDATE/DELETE com ator, quando houver, e é isolada por tenant", async () => {
    const created = await withTenant(appDb, { organizationId: tenantB.organizationId, userId: tenantB.userId }, (trx) =>
      trx.insertInto("companies").values({ organization_id: tenantB.organizationId, name: "Rastreada" }).returning("id").executeTakeFirstOrThrow(),
    );

    await withTenant(appDb, { organizationId: tenantB.organizationId, userId: tenantB.userId }, (trx) =>
      trx.updateTable("companies").set({ segment: "Novo segmento" }).where("id", "=", created.id).execute(),
    );

    await withTenant(appDb, { organizationId: tenantB.organizationId, userId: tenantB.userId }, (trx) =>
      trx.deleteFrom("companies").where("id", "=", created.id).execute(),
    );

    const history = await withTenant(appDb, { organizationId: tenantB.organizationId }, (trx) =>
      trx.selectFrom("audit_log").select(["action", "actor_user_id"]).where("entity_id", "=", created.id).orderBy("created_at", "asc").execute(),
    );
    expect(history.map((h) => h.action)).toEqual(["insert", "update", "delete"]);
    expect(history.every((h) => h.actor_user_id === tenantB.userId)).toBe(true);

    // Tenant A não enxerga a auditoria de B mesmo sabendo o entity_id.
    const asA = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx.selectFrom("audit_log").selectAll().where("entity_id", "=", created.id).execute(),
    );
    expect(asA).toHaveLength(0);
  });

  it("auditoria é imutável: cmcrm_app não tem permissão de UPDATE/DELETE em audit_log", async () => {
    await expect(
      withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
        trx.updateTable("audit_log").set({ action: "forjado" }).where("entity_id", "=", companyId).execute(),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
        trx.deleteFrom("audit_log").where("entity_id", "=", companyId).execute(),
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
