import "dotenv/config";
import { createDb, createPool } from "../src/db.js";
import { withTenant } from "../src/tenant-context.js";

const TENANT_COUNT = 5;
const COMPANIES_PER_TENANT = 30_000;
const BATCH_SIZE = 500;
const EMBEDDINGS_PER_TENANT = 1_000;
const EMBEDDING_DIMENSIONS = 1536;

const SEGMENTS = ["Manufatura", "Alimentício", "Logística", "Varejo", "Serviços financeiros", "Tecnologia", "Saúde", "Construção civil"];
const PREFIXES = ["Acme", "Café Bom Dia", "Vale Verde", "São José", "Norte Forte", "Atlântica", "Horizonte", "União", "Pioneira", "Metrópole"];
const SUFFIXES = ["Indústria", "Comércio", "Distribuidora", "Serviços", "Logística", "Atacado", "Engenharia", "Consultoria"];

function randomInt(max: number): number {
  return Math.floor(Math.random() * max);
}

function randomCompanyName(seed: number): string {
  return `${PREFIXES[randomInt(PREFIXES.length)]} ${SUFFIXES[randomInt(SUFFIXES.length)]} ${seed}`;
}

function randomCnpj(seed: number): string {
  const base = String(seed).padStart(8, "0");
  return `${base.slice(0, 2)}.${base.slice(2, 5)}.${base.slice(5, 8)}/0001-${String(seed % 100).padStart(2, "0")}`;
}

function randomEmbedding(): string {
  const values = Array.from({ length: EMBEDDING_DIMENSIONS }, () => Number((Math.random() * 2 - 1).toFixed(4)));
  return `[${values.join(",")}]`;
}

async function seedTenant(migratorDb: ReturnType<typeof createDb>, appDb: ReturnType<typeof createDb>, index: number) {
  const slug = `perf-tenant-${index}`;
  const existing = await migratorDb.selectFrom("organizations").select("id").where("slug", "=", slug).executeTakeFirst();
  const orgId =
    existing?.id ??
    (await migratorDb.insertInto("organizations").values({ name: `Performance Tenant ${index}`, slug }).returning("id").executeTakeFirstOrThrow()).id;

  const existingCount = await withTenant(appDb, { organizationId: orgId }, (trx) =>
    trx.selectFrom("companies").select(({ fn }) => fn.countAll<string>().as("count")).executeTakeFirstOrThrow(),
  );
  if (Number(existingCount.count) >= COMPANIES_PER_TENANT) {
    console.log(`tenant ${slug}: já tem ${existingCount.count} empresas, pulando`);
    return orgId;
  }

  const start = Date.now();
  const insertedIds: string[] = [];
  await withTenant(appDb, { organizationId: orgId }, async (trx) => {
    for (let batchStart = 0; batchStart < COMPANIES_PER_TENANT; batchStart += BATCH_SIZE) {
      const batch = Array.from({ length: Math.min(BATCH_SIZE, COMPANIES_PER_TENANT - batchStart) }, (_, i) => {
        const seed = batchStart + i;
        return {
          organization_id: orgId,
          name: randomCompanyName(seed),
          segment: SEGMENTS[randomInt(SEGMENTS.length)],
          cnpj: randomCnpj(seed),
          pipeline_value: (randomInt(500_000) + 1000).toFixed(2),
        };
      });
      const inserted = await trx.insertInto("companies").values(batch).returning("id").execute();
      if (insertedIds.length < EMBEDDINGS_PER_TENANT) {
        for (const row of inserted) {
          if (insertedIds.length >= EMBEDDINGS_PER_TENANT) break;
          insertedIds.push(row.id);
        }
      }
    }
  });
  console.log(`tenant ${slug}: ${COMPANIES_PER_TENANT} empresas em ${((Date.now() - start) / 1000).toFixed(1)}s`);

  const embedStart = Date.now();
  await withTenant(appDb, { organizationId: orgId }, async (trx) => {
    for (let i = 0; i < insertedIds.length; i += BATCH_SIZE) {
      const batchIds = insertedIds.slice(i, i + BATCH_SIZE);
      await trx
        .insertInto("company_embeddings")
        .values(batchIds.map((companyId) => ({ organization_id: orgId, company_id: companyId, model: "perf-test-v1", embedding: randomEmbedding() })))
        .execute();
    }
  });
  console.log(`tenant ${slug}: ${insertedIds.length} embeddings em ${((Date.now() - embedStart) / 1000).toFixed(1)}s`);

  return orgId;
}

async function main() {
  const migratorPool = createPool(process.env.MIGRATOR_DATABASE_URL!, 2);
  const migratorDb = createDb(migratorPool);
  const appPool = createPool(process.env.APP_DATABASE_URL!, 3);
  const appDb = createDb(appPool);

  const orgIds: string[] = [];
  for (let i = 1; i <= TENANT_COUNT; i++) {
    orgIds.push(await seedTenant(migratorDb, appDb, i));
  }

  console.log("organizações de performance:", orgIds);
  await appPool.end();
  await migratorPool.end();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
