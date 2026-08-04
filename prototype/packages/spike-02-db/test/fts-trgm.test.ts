import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { appDb, createTestTenant, dropTestTenant, insertCompany, type TestTenant } from "./setup.js";
import { withTenant } from "../src/tenant-context.js";

describe("Busca full-text (FTS) + similaridade (pg_trgm) + unaccent — doc 06 §8.2/§8.3, doc 07 §2.19", () => {
  let tenantA: TestTenant;
  let tenantB: TestTenant;

  beforeAll(async () => {
    tenantA = await createTestTenant("fts-tenant-a");
    tenantB = await createTestTenant("fts-tenant-b");
    await insertCompany(tenantA, { name: "Acme Robótica Industrial", segment: "Manufatura" });
    await insertCompany(tenantA, { name: "Café Bom Dia Atacado", segment: "Alimentício" });
    await insertCompany(tenantA, { name: "Padaria São José", segment: "Varejo alimentício" });
    await insertCompany(tenantB, { name: "Café Bom Dia Sul", segment: "Alimentício" });
  });

  afterAll(async () => {
    await dropTestTenant(tenantA.organizationId);
    await dropTestTenant(tenantB.organizationId);
  });

  it("FTS encontra 'robotica' (sem acento, sem cedilha) contra 'Robótica' indexado", async () => {
    const rows = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      sql<{ id: string; name: string }>`
        select id, name from companies
        where organization_id = current_org_id()
          and search_vector @@ plainto_tsquery('portuguese', f_unaccent('robotica'))
      `.execute(trx),
    );
    expect(rows.rows.map((r) => r.name)).toEqual(["Acme Robótica Industrial"]);
  });

  it("FTS por segmento não vaza empresa de outro tenant com o mesmo segmento", async () => {
    const asA = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      sql<{ name: string }>`
        select name from companies
        where organization_id = current_org_id()
          and search_vector @@ plainto_tsquery('portuguese', f_unaccent('alimenticio'))
        order by name
      `.execute(trx),
    );
    expect(asA.rows.map((r) => r.name)).toEqual(["Café Bom Dia Atacado", "Padaria São José"]);
  });

  it("pg_trgm tolera erro de digitação e falta de acento ('Cafe Bom Dia', sem acento)", async () => {
    const rows = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      sql<{ name: string; score: number }>`
        select name, similarity(f_unaccent(name), f_unaccent('Cafe Bom Dia')) as score
        from companies
        where organization_id = current_org_id()
          and f_unaccent(name) % f_unaccent('Cafe Bom Dia')
        order by score desc
      `.execute(trx),
    );
    expect(rows.rows[0]?.name).toBe("Café Bom Dia Atacado");
    expect(rows.rows.some((r) => r.name === "Café Bom Dia Sul")).toBe(false);
  });

  // Se os índices GIN de FTS/trgm são de fato usados pelo planner (em vez de Seq Scan)
  // só é uma pergunta honesta com volume realista — numa tabela de poucas linhas como
  // esta fixture, o Postgres prefere Seq Scan de propósito (é mais barato). Essa prova
  // está em perf/explain-analyze.ts, contra a base de ~200 mil linhas semeada.
});
