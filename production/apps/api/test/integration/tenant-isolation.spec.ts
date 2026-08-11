import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTestDbConnections,
  createSyntheticOrg,
  createSyntheticUser,
  deleteSyntheticOrg,
  getAppDb,
  tenantOf,
  withTenant,
  type SyntheticOrg,
  type SyntheticUser,
} from "../helpers/test-db.js";

/**
 * TESTE MAIS IMPORTANTE DA FASE 2 (docs/engineering-control/prompts/fase-02-testes.md,
 * plano operacional item 6; R2 na matriz de riscos). RLS por `organization_id` é a ÚNICA
 * barreira de isolamento multi-tenant hoje (doc 10 §2 item 4) — nenhuma camada de aplicação
 * filtra por tenant independentemente. Se esta suíte passa "por acaso" (query já filtrando
 * por org_id na aplicação, RLS nunca exercitado de verdade), o teste não vale nada: por isso
 * passa exclusivamente pelo MESMO caminho de produção (`withTenant()` + role `cmcrm_app`,
 * nunca `cmcrm_migrator`) e, antes de integrar ao CI, foi rodado uma vez com a política RLS
 * de `companies` propositalmente derrubada (`alter table companies disable row level
 * security` direto no banco de teste) para confirmar que ele FALHA nesse cenário — ver nota
 * de evidência no relatório de fechamento da Fase 2.
 */
describe("isolamento cross-tenant (RLS)", () => {
  let orgA: SyntheticOrg;
  let orgB: SyntheticOrg;
  let userA: SyntheticUser;
  let userB: SyntheticUser;
  let companyAId: string;
  let companyBId: string;

  beforeAll(async () => {
    orgA = await createSyntheticOrg("fase02-tenant-a");
    orgB = await createSyntheticOrg("fase02-tenant-b");
    userA = await createSyntheticUser(orgA, "admin@tenant-a.test", "org_admin");
    userB = await createSyntheticUser(orgB, "admin@tenant-b.test", "org_admin");

    const db = getAppDb();
    companyAId = await withTenant(db, tenantOf(orgA, userA), async (trx) => {
      const row = await trx
        .insertInto("companies")
        .values({ organization_id: orgA.id, name: "Empresa sigilosa do Tenant A" })
        .returning("id")
        .executeTakeFirstOrThrow();
      return row.id;
    });
    companyBId = await withTenant(db, tenantOf(orgB, userB), async (trx) => {
      const row = await trx
        .insertInto("companies")
        .values({ organization_id: orgB.id, name: "Empresa sigilosa do Tenant B" })
        .returning("id")
        .executeTakeFirstOrThrow();
      return row.id;
    });
  });

  afterAll(async () => {
    await deleteSyntheticOrg(orgA.id);
    await deleteSyntheticOrg(orgB.id);
    await closeTestDbConnections();
  });

  it("tenant A só enxerga a própria empresa via SELECT (RLS, não filtro de app)", async () => {
    const db = getAppDb();
    const rows = await withTenant(db, tenantOf(orgA, userA), (trx) =>
      trx.selectFrom("companies").select(["id", "name", "organization_id"]).execute(),
    );
    expect(rows.map((r) => r.id)).toContain(companyAId);
    expect(rows.map((r) => r.id)).not.toContain(companyBId);
    expect(rows.every((r) => r.organization_id === orgA.id)).toBe(true);
    expect(rows.some((r) => r.name.includes("Tenant B"))).toBe(false);
  });

  it("tenant B só enxerga a própria empresa via SELECT (RLS, não filtro de app)", async () => {
    const db = getAppDb();
    const rows = await withTenant(db, tenantOf(orgB, userB), (trx) =>
      trx.selectFrom("companies").select(["id", "name", "organization_id"]).execute(),
    );
    expect(rows.map((r) => r.id)).toContain(companyBId);
    expect(rows.map((r) => r.id)).not.toContain(companyAId);
    expect(rows.some((r) => r.name.includes("Tenant A"))).toBe(false);
  });

  it("tenant B tentando ler a empresa do tenant A por ID direto recebe vazio, não erro nem dado", async () => {
    const db = getAppDb();
    const row = await withTenant(db, tenantOf(orgB, userB), (trx) =>
      trx.selectFrom("companies").select(["id"]).where("id", "=", companyAId).executeTakeFirst(),
    );
    expect(row).toBeUndefined();
  });

  it("tenant B tentando UPDATE na empresa do tenant A afeta 0 linhas (RLS bloqueia a escrita, não só a leitura)", async () => {
    const db = getAppDb();
    const result = await withTenant(db, tenantOf(orgB, userB), (trx) =>
      trx
        .updateTable("companies")
        .set({ name: "sequestrada pelo tenant B" })
        .where("id", "=", companyAId)
        .executeTakeFirst(),
    );
    expect(Number(result.numUpdatedRows)).toBe(0);

    // Confirma que o dado do tenant A não mudou (o UPDATE realmente não teve efeito, não só
    // "afetou 0 linhas reportadas" por acaso de alguma outra causa).
    const untouched = await withTenant(db, tenantOf(orgA, userA), (trx) =>
      trx
        .selectFrom("companies")
        .select(["name"])
        .where("id", "=", companyAId)
        .executeTakeFirstOrThrow(),
    );
    expect(untouched.name).toBe("Empresa sigilosa do Tenant A");
  });

  it("tenant B tentando DELETE na empresa do tenant A afeta 0 linhas", async () => {
    const db = getAppDb();
    const result = await withTenant(db, tenantOf(orgB, userB), (trx) =>
      trx.deleteFrom("companies").where("id", "=", companyAId).executeTakeFirst(),
    );
    expect(Number(result.numDeletedRows)).toBe(0);
  });

  it("organizations: tenant A não enumera a organização do tenant B via SELECT direto", async () => {
    const db = getAppDb();
    const rows = await withTenant(db, tenantOf(orgA, userA), (trx) =>
      trx.selectFrom("organizations").select(["id"]).execute(),
    );
    expect(rows.map((r) => r.id)).toContain(orgA.id);
    expect(rows.map((r) => r.id)).not.toContain(orgB.id);
  });

  it("users: tenant B não enxerga o admin do tenant A por e-mail", async () => {
    const db = getAppDb();
    const row = await withTenant(db, tenantOf(orgB, userB), (trx) =>
      trx.selectFrom("users").select(["id"]).where("email", "=", userA.email).executeTakeFirst(),
    );
    expect(row).toBeUndefined();
  });
});
