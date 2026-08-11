import { sql, type Kysely } from "kysely";

/**
 * Fase 6 (doc 10 §3): módulos `documents`/`meetings`, cada um dono das próprias tabelas (doc
 * 10 §2 item 3). Primeira migration do Gate F a habilitar `pgvector` em produção (extensão já
 * usada para embeddings desde o Spike 2, ADR 0002, nunca antes ligada nas migrations reais de
 * `production/`) — `pgvector/pgvector:pg18` (imagem do `cmcrm-prod-postgres`) já traz a
 * extensão disponível, só falta `create extension`. Dimensão 1536 casa com
 * `text-embedding-3-small` (mesma decisão do Spike 2 §migration 0006), índice HNSW (mesmo
 * motivo do spike: não exige volume mínimo treinado antes de ficar útil).
 *
 * Tabelas novas, ambas com grant/policy completos (select/insert/update/delete) desde a
 * criação — diferente do achado repetido nas Fases 1/5 (tabela existente ganhando seu
 * PRIMEIRO update sem grant revisado), aqui não há esse risco porque a tabela nasce já com o
 * grant certo.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`create extension if not exists vector`.execute(db);

  // --- documents --------------------------------------------------------------------------
  await db.schema
    .createTable("documents")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("file_name", "text", (c) => c.notNull())
    .addColumn("storage_key", "text", (c) => c.notNull())
    .addColumn("declared_mime_type", "text", (c) => c.notNull())
    .addColumn("detected_mime_type", "text")
    .addColumn("size_bytes", "bigint", (c) => c.notNull())
    .addColumn("checksum_sha256", "text")
    // 'enviado' | 'processando' | 'infectado' | 'processado' | 'falha'.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("enviado"))
    // 'clean' | 'infected' | 'error', null até o scan real do ClamAV rodar (activity do Temporal).
    .addColumn("scan_verdict", "text")
    .addColumn("num_pages", "integer")
    .addColumn("num_chunks", "integer")
    .addColumn("embedded_chunks", "integer")
    .addColumn("total_embedding_cost_usd", "numeric")
    .addColumn("error_message", "text")
    .addColumn("uploaded_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("documents_org_company_idx")
    .on("documents")
    .columns(["organization_id", "company_id"])
    .execute();
  await db.schema
    .createIndex("documents_org_opportunity_idx")
    .on("documents")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  await db.schema
    .createIndex("documents_org_created_by_idx")
    .on("documents")
    .columns(["organization_id", "uploaded_by_user_id"])
    .execute();

  await sql`create trigger documents_set_updated_at before update on documents for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`alter table documents enable row level security`.execute(db);
  await sql`alter table documents force row level security`.execute(db);
  await sql`create policy documents_select on documents for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy documents_insert on documents for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy documents_update on documents for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy documents_delete on documents for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on documents to cmcrm_app`.execute(db);

  // --- document_chunks (extração + embeddings reais, doc 06 §12.1) ------------------------
  await db.schema
    .createTable("document_chunks")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("document_id", "uuid", (c) =>
      c.notNull().references("documents.id").onDelete("cascade"),
    )
    .addColumn("chunk_index", "integer", (c) => c.notNull())
    .addColumn("page", "integer", (c) => c.notNull())
    .addColumn("start_offset", "integer", (c) => c.notNull())
    .addColumn("end_offset", "integer", (c) => c.notNull())
    .addColumn("text", "text", (c) => c.notNull())
    .addColumn("embedding_model", "text", (c) => c.notNull())
    .addColumn("embedding", sql`vector(1536)`, (c) => c.notNull())
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("document_chunks_document_index_key", ["document_id", "chunk_index"])
    .execute();

  await db.schema
    .createIndex("document_chunks_org_document_idx")
    .on("document_chunks")
    .columns(["organization_id", "document_id"])
    .execute();
  await sql`create index document_chunks_hnsw_idx on document_chunks using hnsw (embedding vector_cosine_ops)`.execute(
    db,
  );

  await sql`alter table document_chunks enable row level security`.execute(db);
  await sql`alter table document_chunks force row level security`.execute(db);
  await sql`create policy document_chunks_select on document_chunks for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy document_chunks_insert on document_chunks for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy document_chunks_update on document_chunks for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy document_chunks_delete on document_chunks for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on document_chunks to cmcrm_app`.execute(db);

  // --- meetings -----------------------------------------------------------------------------
  await db.schema
    .createTable("meetings")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("title", "text", (c) => c.notNull())
    // 'interna' | 'externa'.
    .addColumn("kind", "text", (c) => c.notNull().defaultTo("externa"))
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("scheduled_at", "timestamptz", (c) => c.notNull())
    .addColumn("attendee_names", sql`text[]`, (c) => c.notNull().defaultTo(sql`'{}'::text[]`))
    // 'agendada' | 'processando' | 'processada' | 'falha'.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("agendada"))
    .addColumn("recording_storage_key", "text")
    .addColumn("recording_declared_mime_type", "text")
    .addColumn("transcript_text", "text")
    // id do TranscriptionProvider realmente usado (ex. 'openai:whisper-1') — nunca confundir
    // com o provider default decidido (Deepgram Nova-3, ainda sem credencial, ADR 0010 §5).
    .addColumn("transcript_provider", "text")
    .addColumn("briefing_summary", "text")
    .addColumn("briefing_action_items", sql`text[]`)
    .addColumn("processing_error", "text")
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("meetings_org_scheduled_idx")
    .on("meetings")
    .columns(["organization_id", "scheduled_at"])
    .execute();
  await db.schema
    .createIndex("meetings_org_company_idx")
    .on("meetings")
    .columns(["organization_id", "company_id"])
    .execute();
  await db.schema
    .createIndex("meetings_org_opportunity_idx")
    .on("meetings")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  await db.schema
    .createIndex("meetings_org_created_by_idx")
    .on("meetings")
    .columns(["organization_id", "created_by_user_id"])
    .execute();

  await sql`create trigger meetings_set_updated_at before update on meetings for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`alter table meetings enable row level security`.execute(db);
  await sql`alter table meetings force row level security`.execute(db);
  await sql`create policy meetings_select on meetings for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy meetings_insert on meetings for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy meetings_update on meetings for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy meetings_delete on meetings for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on meetings to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("meetings").execute();
  await db.schema.dropTable("document_chunks").execute();
  await db.schema.dropTable("documents").execute();
}
