import "dotenv/config";
import { createDb, createPool } from "../src/db.js";
import { withTenant } from "../src/tenant-context.js";

// Criação de organização é privilegiada (migrator, dono das tabelas, ignora RLS por
// padrão do Postgres) — nunca passa pela role de aplicação. Ver migrations/0003.
async function seedOrganization(migratorDb: ReturnType<typeof createDb>, name: string, slug: string) {
  const existing = await migratorDb.selectFrom("organizations").select("id").where("slug", "=", slug).executeTakeFirst();
  if (existing) return existing.id;
  const created = await migratorDb
    .insertInto("organizations")
    .values({ name, slug })
    .returning("id")
    .executeTakeFirstOrThrow();
  return created.id;
}

interface CompanySeed {
  name: string;
  segment: string;
  cnpj: string;
  pipeline_value: string;
}

// Usuário e empresas na MESMA transação (mesma chamada withTenant): abrir uma segunda
// transação para as empresas veria o usuário como não commitado ainda (achado real deste
// spike, corrigido depois de reproduzir um erro de FK — ver ADR 0002, seção de migrations/seed).
async function seedTenant(appDb: ReturnType<typeof createDb>, organizationId: string, adminEmail: string, adminName: string, companies: CompanySeed[]) {
  await withTenant(appDb, { organizationId }, async (trx) => {
    const admin = await trx
      .insertInto("users")
      .values({ organization_id: organizationId, email: adminEmail, name: adminName, role: "admin" })
      .onConflict((oc) => oc.columns(["organization_id", "email"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    const ownerId = admin?.id ?? (await trx.selectFrom("users").select("id").where("email", "=", adminEmail).executeTakeFirstOrThrow()).id;

    const existingCompanies = await trx.selectFrom("companies").select("id").where("organization_id", "=", organizationId).execute();
    if (existingCompanies.length > 0) return;

    await trx
      .insertInto("companies")
      .values(companies.map((c) => ({ organization_id: organizationId, owner_user_id: ownerId, ...c })))
      .execute();
  });
}

async function main() {
  const migratorUrl = process.env.MIGRATOR_DATABASE_URL;
  const appUrl = process.env.APP_DATABASE_URL;
  if (!migratorUrl || !appUrl) throw new Error("MIGRATOR_DATABASE_URL e APP_DATABASE_URL precisam estar no .env");

  const migratorPool = createPool(migratorUrl, 1);
  const migratorDb = createDb(migratorPool);
  const appPool = createPool(appUrl, 5);
  const appDb = createDb(appPool);

  const acmeId = await seedOrganization(migratorDb, "Acme Consultoria", "acme");
  const cafeId = await seedOrganization(migratorDb, "Café Bom Dia Alimentos", "cafe-bom-dia");

  await seedTenant(appDb, acmeId, "admin@acme.test", "Admin Acme", [
    { name: "Acme Robótica Industrial", segment: "Manufatura", cnpj: "11.111.111/0001-11", pipeline_value: "450000.00" },
    { name: "Acme Logística e Transporte", segment: "Logística", cnpj: "11.111.111/0002-92", pipeline_value: "120000.00" },
  ]);

  await seedTenant(appDb, cafeId, "admin@cafebomdia.test", "Admin Café Bom Dia", [
    { name: "Café Bom Dia Atacado", segment: "Alimentício", cnpj: "22.222.222/0001-22", pipeline_value: "80000.00" },
    { name: "Padaria São José", segment: "Varejo alimentício", cnpj: "22.222.222/0002-03", pipeline_value: "35000.00" },
  ]);

  console.log("seed concluído");
  console.log(JSON.stringify({ acmeId, cafeId }, null, 2));

  await appPool.end();
  await migratorPool.end();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
