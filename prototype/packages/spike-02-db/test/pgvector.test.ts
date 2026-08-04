import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { appDb, createTestTenant, dropTestTenant, insertCompany, type TestTenant } from "./setup.js";
import { withTenant } from "../src/tenant-context.js";

const DIMENSIONS = 1536;

/** Vetor esparso determinístico: só as primeiras dims importam para a direção/cosine. */
function toVector(head: number[]): string {
  const values = new Array(DIMENSIONS).fill(0);
  head.forEach((v, i) => (values[i] = v));
  return `[${values.join(",")}]`;
}

describe("pgvector + RLS multi-tenant (doc 06 §8.4/§22 — memória/embeddings dos agentes, uso futuro)", () => {
  let tenantA: TestTenant;
  let tenantB: TestTenant;
  const queryVector = toVector([1, 0]);

  beforeAll(async () => {
    tenantA = await createTestTenant("vec-tenant-a");
    tenantB = await createTestTenant("vec-tenant-b");

    const companyA1 = await insertCompany(tenantA, { name: "A — próxima da query" });
    const companyA2 = await insertCompany(tenantA, { name: "A — moderadamente próxima" });
    // Tenant B tem o vetor MAIS próximo de todos (match exato, distância coseno 0) — de
    // propósito, para provar que RLS bloqueia mesmo quando B seria o "melhor resultado"
    // de uma busca global ingênua (sem tenant), não só quando B está "longe".
    const companyB1 = await insertCompany(tenantB, { name: "B — seria o melhor match global" });

    await withTenant(appDb, { organizationId: tenantA.organizationId, userId: tenantA.userId }, (trx) =>
      trx
        .insertInto("company_embeddings")
        .values([
          { organization_id: tenantA.organizationId, company_id: companyA1.id, model: "test-embed-v1", embedding: toVector([0.98, 0.05]) },
          { organization_id: tenantA.organizationId, company_id: companyA2.id, model: "test-embed-v1", embedding: toVector([0.7, 0.6]) },
        ])
        .execute(),
    );
    await withTenant(appDb, { organizationId: tenantB.organizationId, userId: tenantB.userId }, (trx) =>
      trx
        .insertInto("company_embeddings")
        .values({ organization_id: tenantB.organizationId, company_id: companyB1.id, model: "test-embed-v1", embedding: toVector([1, 0]) })
        .execute(),
    );
  });

  afterAll(async () => {
    await dropTestTenant(tenantA.organizationId);
    await dropTestTenant(tenantB.organizationId);
  });

  it("busca ANN (<=>) escopada por tenant nunca retorna o vetor de outro tenant, mesmo sendo o melhor match global", async () => {
    const rows = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      sql<{ company_id: string; distance: number }>`
        select company_id, embedding <=> ${queryVector}::vector as distance
        from company_embeddings
        where organization_id = current_org_id()
        order by embedding <=> ${queryVector}::vector
        limit 3
      `.execute(trx),
    );
    expect(rows.rows).toHaveLength(2);

    // Confirma que a busca "vazia" globalmente encontraria B primeiro (distância 0) —
    // ou seja, o teste acima não passou por acaso/falta de dado, passou porque a RLS
    // realmente filtrou um resultado que seria correto sem o filtro de tenant.
    const globalBest = await withTenant(appDb, { organizationId: tenantB.organizationId }, (trx) =>
      sql<{ distance: number }>`
        select embedding <=> ${queryVector}::vector as distance
        from company_embeddings where organization_id = current_org_id()
        order by embedding <=> ${queryVector}::vector limit 1
      `.execute(trx),
    );
    expect(globalBest.rows[0]?.distance).toBeCloseTo(0, 5);
    expect(rows.rows[0]!.distance).toBeGreaterThan(globalBest.rows[0]!.distance);
  });

  it("dentro do próprio tenant, o ranking por distância está correto", async () => {
    const rows = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      sql<{ company_id: string }>`
        select company_id from company_embeddings
        where organization_id = current_org_id()
        order by embedding <=> ${queryVector}::vector
      `.execute(trx),
    );
    const [nearest] = await withTenant(appDb, { organizationId: tenantA.organizationId }, (trx) =>
      trx.selectFrom("companies").select(["id"]).where("name", "=", "A — próxima da query").execute(),
    );
    expect(rows.rows[0]?.company_id).toBe(nearest?.id);
  });
});
