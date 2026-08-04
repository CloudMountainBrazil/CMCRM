import "dotenv/config";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "kysely";
import { createDb, createPool } from "../src/db.js";
import { withTenant } from "../src/tenant-context.js";

const here = path.dirname(fileURLToPath(import.meta.url));

interface Sample {
  companyName: string;
  cnpj: string;
}

interface Case {
  title: string;
  build: (sample: Sample) => ReturnType<typeof sql>;
}

const cases: Case[] = [
  {
    title: "Listagem paginada de empresas (tela Empresas, doc 04)",
    build: () => sql`
      select id, name, pipeline_value from companies
      where organization_id = current_org_id()
      order by created_at desc
      limit 50 offset 500
    `,
  },
  {
    title: "Busca full-text por termo comum ('logistica', ~1 em cada 4 empresas do dataset sintético)",
    build: () => sql`
      select id, name from companies
      where organization_id = current_org_id()
        and search_vector @@ plainto_tsquery('portuguese', f_unaccent('logistica'))
      limit 50
    `,
  },
  {
    title: "Busca full-text pelo CNPJ exato de uma empresa (seletiva, deve bater 1 linha)",
    build: (sample) => sql`
      select id, name from companies
      where organization_id = current_org_id()
        and search_vector @@ plainto_tsquery('simple', ${sample.cnpj})
    `,
  },
  {
    title: "Similaridade trigram contra termo comum ('Acme Comercio', tolerante a erro)",
    build: () => sql`
      select name, similarity(f_unaccent(name), f_unaccent('Acme Comercio')) as score
      from companies
      where organization_id = current_org_id()
        and f_unaccent(name) % f_unaccent('Acme Comercio')
      order by score desc
      limit 20
    `,
  },
  {
    title: "Similaridade trigram contra o nome exato de uma empresa (seletiva)",
    build: (sample) => sql`
      select name, similarity(f_unaccent(name), f_unaccent(${sample.companyName})) as score
      from companies
      where organization_id = current_org_id()
        and f_unaccent(name) % f_unaccent(${sample.companyName})
      order by score desc
      limit 20
    `,
  },
  {
    title: "Busca semântica pgvector (ANN, HNSW, cosine)",
    build: () => sql`
      select company_id, embedding <=> (select embedding from company_embeddings where organization_id = current_org_id() limit 1) as distance
      from company_embeddings
      where organization_id = current_org_id()
      order by embedding <=> (select embedding from company_embeddings where organization_id = current_org_id() limit 1)
      limit 10
    `,
  },
  {
    title: "Trilha de auditoria de uma empresa (tela 360, doc 04)",
    build: () => sql`
      select action, actor_user_id, created_at from audit_log
      where organization_id = current_org_id()
      order by created_at desc
      limit 50
    `,
  },
];

async function main() {
  const orgSlug = process.argv[2] ?? "perf-tenant-1";
  const appPool = createPool(process.env.APP_DATABASE_URL!, 2);
  const appDb = createDb(appPool);
  const migratorPool = createPool(process.env.MIGRATOR_DATABASE_URL!, 1);
  const migratorDb = createDb(migratorPool);

  const org = await migratorDb.selectFrom("organizations").select(["id", "slug"]).where("slug", "=", orgSlug).executeTakeFirstOrThrow();
  const companyCount = await withTenant(appDb, { organizationId: org.id }, (trx) =>
    trx.selectFrom("companies").select(({ fn }) => fn.countAll<string>().as("count")).executeTakeFirstOrThrow(),
  );
  const sampleRow = await withTenant(appDb, { organizationId: org.id }, (trx) =>
    trx.selectFrom("companies").select(["name", "cnpj"]).where("cnpj", "is not", null).limit(1).executeTakeFirstOrThrow(),
  );
  const sample: Sample = { companyName: sampleRow.name, cnpj: sampleRow.cnpj! };

  const lines: string[] = [];
  lines.push(`# EXPLAIN ANALYZE — Spike 2, ${new Date().toISOString()}`);
  lines.push("");
  lines.push(`Tenant: \`${org.slug}\` (${org.id}) — ${companyCount.count} empresas. Amostra usada nos casos seletivos: \`${sample.companyName}\` / \`${sample.cnpj}\`.`);
  lines.push("");

  for (const testCase of cases) {
    const query = testCase.build(sample);
    const explainSql = sql`explain (analyze, buffers, format text) ${query}`;
    const result = await withTenant(appDb, { organizationId: org.id }, (trx) => explainSql.execute(trx));
    const planLines = (result.rows as Array<Record<string, string>>).map((r) => Object.values(r)[0] ?? "");

    lines.push(`## ${testCase.title}`);
    lines.push("");
    lines.push("```");
    lines.push(...planLines);
    lines.push("```");
    lines.push("");
  }

  const outPath = path.join(here, "RESULTS.md");
  await fs.writeFile(outPath, lines.join("\n"));
  console.log(`resultado escrito em ${outPath}`);

  await appPool.end();
  await migratorPool.end();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
