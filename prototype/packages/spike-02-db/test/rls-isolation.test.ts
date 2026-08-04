import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { appDb, createTestTenant, dropTestTenant, insertCompany, type TestTenant } from "./setup.js";
import { withTenant } from "../src/tenant-context.js";

describe("RLS multi-tenant — isolamento real (doc 06 §22, Spike 02)", () => {
  let tenantA: TestTenant;
  let tenantB: TestTenant;
  let companyAId: string;
  let companyBId: string;

  beforeAll(async () => {
    tenantA = await createTestTenant("rls-tenant-a");
    tenantB = await createTestTenant("rls-tenant-b");
    companyAId = (await insertCompany(tenantA, { name: "Empresa Só do Tenant A" })).id;
    companyBId = (await insertCompany(tenantB, { name: "Empresa Só do Tenant B" })).id;
  });

  afterAll(async () => {
    await dropTestTenant(tenantA.organizationId);
    await dropTestTenant(tenantB.organizationId);
  });

  it("cada tenant só enxerga suas próprias empresas via query normal", async () => {
    const asA = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx.selectFrom("companies").selectAll().execute(),
    );
    expect(asA.map((c) => c.id)).toEqual([companyAId]);

    const asB = await withTenant(appDb, { organizationId: tenantB.organizationId }, (trx) =>
      trx.selectFrom("companies").selectAll().execute(),
    );
    expect(asB.map((c) => c.id)).toEqual([companyBId]);
  });

  it("BUG SIMULADO: query da aplicação sem nenhum WHERE organization_id ainda assim não vaza dado de outro tenant", async () => {
    // Isto é deliberado: nenhum .where() de tenant, exatamente o bug que um dev
    // cometeria esquecendo o filtro. Se isto vazar linha de outro tenant, RLS falhou.
    const leaked = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx.selectFrom("companies").selectAll().execute(),
    );
    expect(leaked.every((c) => c.organization_id === tenantA.organizationId)).toBe(true);
    expect(leaked.some((c) => c.id === companyBId)).toBe(false);
  });

  it("sem contexto de tenant nenhum, a query falha fechada (0 linhas, não erro, não vazamento)", async () => {
    const rows = await appDb.selectFrom("companies").selectAll().where("id", "=", companyAId).execute();
    expect(rows).toHaveLength(0);
  });

  it("INSERT com organization_id de outro tenant é rejeitado mesmo que o contexto de sessão esteja correto", async () => {
    // Simula bug de aplicação que confia no organization_id vindo do corpo da requisição
    // em vez do contexto de sessão (o que doc 06 §7.6 explicitamente proíbe).
    await expect(
      withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
        trx.insertInto("companies").values({ organization_id: tenantB.organizationId, name: "Injeção cross-tenant" }).execute(),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("UPDATE cross-tenant não altera nenhuma linha (RLS filtra silenciosamente, não é erro)", async () => {
    const result = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx.updateTable("companies").set({ name: "Tentativa de sequestro" }).where("id", "=", companyBId).executeTakeFirst(),
    );
    expect(result.numUpdatedRows).toBe(0n);

    const stillIntact = await withTenant(appDb, { organizationId: tenantB.organizationId }, (trx) =>
      trx.selectFrom("companies").select("name").where("id", "=", companyBId).executeTakeFirstOrThrow(),
    );
    expect(stillIntact.name).toBe("Empresa Só do Tenant B");
  });

  it("DELETE cross-tenant não apaga nenhuma linha", async () => {
    const result = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx.deleteFrom("companies").where("id", "=", companyBId).executeTakeFirst(),
    );
    expect(result.numDeletedRows).toBe(0n);
  });

  it("a role de aplicação não tem BYPASSRLS nem é dona das tabelas (senão o teste inteiro seria inválido)", async () => {
    const row = await sql<{ rolbypassrls: boolean; is_owner: boolean }>`
      select
        r.rolbypassrls,
        exists(select 1 from pg_tables t where t.tablename = 'companies' and t.tableowner = r.rolname) as is_owner
      from pg_roles r where r.rolname = 'cmcrm_app'
    `.execute(appDb);
    expect(row.rows[0]?.rolbypassrls).toBe(false);
    expect(row.rows[0]?.is_owner).toBe(false);
  });
});
