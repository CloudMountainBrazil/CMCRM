import { randomUUID } from "node:crypto";
import { createDb, createPool } from "../src/db.js";
import { withTenant } from "../src/tenant-context.js";

export const migratorPool = createPool(requireEnv("MIGRATOR_DATABASE_URL"), 3);
export const migratorDb = createDb(migratorPool);
export const appPool = createPool(requireEnv("APP_DATABASE_URL"), 5);
export const appDb = createDb(appPool);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} ausente — copiar .env.example para .env`);
  return value;
}

export interface TestTenant {
  organizationId: string;
  userId: string;
  slug: string;
}

/** Cria org+usuário via role migrator (privilegiado, ignora RLS) — nunca via cmcrm_app. */
export async function createTestTenant(namePrefix: string): Promise<TestTenant> {
  const suffix = randomUUID().slice(0, 8);
  const slug = `${namePrefix}-${suffix}`;
  const org = await migratorDb
    .insertInto("organizations")
    .values({ name: `${namePrefix} ${suffix}`, slug })
    .returning("id")
    .executeTakeFirstOrThrow();

  const user = await migratorDb
    .insertInto("users")
    .values({ organization_id: org.id, email: `admin@${slug}.test`, name: `Admin ${namePrefix}`, role: "admin" })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { organizationId: org.id, userId: user.id, slug };
}

/**
 * Apaga a org via migrator — cascata derruba users/companies/embeddings. audit_log não
 * tem FK para organizations (proposital, ver migrations/0005) então é limpo à parte aqui,
 * só para não acumular lixo entre execuções de teste — não é assim que uma purga real
 * de tenant apagaria auditoria em produção.
 */
export async function dropTestTenant(organizationId: string): Promise<void> {
  await migratorDb.deleteFrom("audit_log").where("organization_id", "=", organizationId).execute();
  await migratorDb.deleteFrom("organizations").where("id", "=", organizationId).execute();
}

export async function insertCompany(
  tenant: TestTenant,
  values: { name: string; segment?: string; cnpj?: string; pipeline_value?: string },
) {
  return withTenant(appDb, { organizationId: tenant.organizationId, userId: tenant.userId }, (trx) =>
    trx
      .insertInto("companies")
      .values({ organization_id: tenant.organizationId, owner_user_id: tenant.userId, ...values })
      .returning(["id", "name"])
      .executeTakeFirstOrThrow(),
  );
}
