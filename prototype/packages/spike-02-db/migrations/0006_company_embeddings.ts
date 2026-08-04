import { Kysely, sql } from "kysely";

// Uso futuro (memória/embeddings dos agentes de IA, doc 06 §11) — este spike só precisa
// provar que o schema suporta pgvector combinado com RLS multi-tenant, não escolher
// modelo de embedding. 1536 dims casa com text-embedding-3-small (OpenAI) e é o maior
// candidato realista entre os adapters previstos (doc 06 §11.2); trocar de modelo no
// futuro é migração de coluna, não replanejamento de schema.
const EMBEDDING_DIMENSIONS = 1536;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("company_embeddings")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) => c.notNull().references("organizations.id").onDelete("cascade"))
    .addColumn("company_id", "uuid", (c) => c.notNull().references("companies.id").onDelete("cascade"))
    .addColumn("model", "text", (c) => c.notNull())
    .addColumn("embedding", sql`vector(${sql.raw(String(EMBEDDING_DIMENSIONS))})`, (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("company_embeddings_company_model_key", ["company_id", "model"])
    .execute();

  await db.schema
    .createIndex("company_embeddings_org_idx")
    .on("company_embeddings")
    .columns(["organization_id", "company_id"])
    .execute();

  // HNSW (não IVFFlat): não exige treinar o índice contra um volume mínimo antes de ficar
  // útil, e o doc 06 §8.4 não define volume-alvo ainda — melhor default para um spike.
  await sql`
    create index company_embeddings_hnsw_idx on company_embeddings
    using hnsw (embedding vector_cosine_ops)
  `.execute(db);

  await sql`alter table company_embeddings enable row level security`.execute(db);
  await sql`alter table company_embeddings force row level security`.execute(db);
  await sql`create policy company_embeddings_select on company_embeddings for select using (organization_id = current_org_id())`.execute(db);
  await sql`create policy company_embeddings_insert on company_embeddings for insert with check (organization_id = current_org_id())`.execute(db);
  await sql`
    create policy company_embeddings_update on company_embeddings for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy company_embeddings_delete on company_embeddings for delete using (organization_id = current_org_id())`.execute(db);

  await sql`grant select, insert, update, delete on company_embeddings to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("company_embeddings").execute();
}
