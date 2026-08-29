import { sql, type Kysely } from "kysely";

/**
 * F5 (mensageria interna Comercial↔PreSales) — três tabelas novas, mesma disciplina de
 * `0008_documents_meetings.ts`: RLS habilitada e FORÇADA, quatro policies por tabela
 * (select/insert/update/delete) sobre `organization_id = current_org_id()`, grant explícito a
 * `cmcrm_app`, índices por `(organization_id, ...)`, trigger `set_updated_at` onde há
 * `updated_at`.
 *
 * ## Por que thread por OPORTUNIDADE, e não por demanda
 *
 * Uma oportunidade pode gerar várias demandas sucessivas no PreSales ao longo do tempo (nova
 * rodada, novo edital, retomada). A thread de mensagens precisa sobreviver a essa sucessão —
 * amarrá-la à demanda faria a conversa "recomeçar do zero" a cada nova demanda, perdendo o
 * histórico exatamente quando ele mais importa (contexto de uma negociação em andamento).
 *
 * ## `checksum_sha256` de `opportunity_message_attachments`: gravado uma vez, nunca reescrito
 *
 * Mesma classe de bug já encontrada e corrigida nesta branch em
 * `infra/temporal/src/activities.ts` (`persistDocumentResultActivity` sobrescrevendo o hash com
 * `?? null` sempre que a activity rodava sem o valor de novo). Aqui o desenho evita a classe
 * inteira: o checksum é calculado e gravado no INSERT (via `putObject`, que já o calcula
 * corretamente a partir do conteúdo real gravado em disco) e a activity de scan do anexo
 * (`persistMessageAttachmentScanResultActivity`) só atualiza `status`/`scan_verdict`/
 * `error_message` — nunca `checksum_sha256`.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // --- opportunity_message_threads --------------------------------------------------------
  await db.schema
    .createTable("opportunity_message_threads")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    .addColumn("last_message_at", "timestamptz")
    // Primeiros ~140 caracteres do body, ou "📎 nome-do-arquivo" quando a mensagem só tem anexo.
    .addColumn("last_message_preview", "text")
    // true quando a última mensagem foi do PreSales e ninguém do lado Comercial respondeu
    // ainda — alimenta o item novo do Meu Dia. Volta a false assim que um usuário Comercial
    // manda mensagem nesta thread.
    .addColumn("awaiting_comercial_response", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("opportunity_message_threads_opportunity_key", ["opportunity_id"])
    .execute();

  await db.schema
    .createIndex("opportunity_message_threads_org_opportunity_idx")
    .on("opportunity_message_threads")
    .columns(["organization_id", "opportunity_id"])
    .execute();
  await db.schema
    .createIndex("opportunity_message_threads_org_awaiting_idx")
    .on("opportunity_message_threads")
    .columns(["organization_id", "awaiting_comercial_response"])
    .execute();

  await sql`create trigger opportunity_message_threads_set_updated_at before update on opportunity_message_threads for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`alter table opportunity_message_threads enable row level security`.execute(db);
  await sql`alter table opportunity_message_threads force row level security`.execute(db);
  await sql`create policy opportunity_message_threads_select on opportunity_message_threads for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_message_threads_insert on opportunity_message_threads for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_message_threads_update on opportunity_message_threads for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_message_threads_delete on opportunity_message_threads for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on opportunity_message_threads to cmcrm_app`.execute(
    db,
  );

  // --- opportunity_messages -----------------------------------------------------------------
  await db.schema
    .createTable("opportunity_messages")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("thread_id", "uuid", (c) =>
      c.notNull().references("opportunity_message_threads.id").onDelete("cascade"),
    )
    // Denormalizado a partir da thread: evita join na policy/consulta mais comum (listar
    // mensagens de uma oportunidade).
    .addColumn("opportunity_id", "uuid", (c) =>
      c.notNull().references("opportunities.id").onDelete("cascade"),
    )
    // 'comercial' | 'presales'.
    .addColumn("sender_side", "text", (c) => c.notNull())
    // Preenchido só quando sender_side='comercial'.
    .addColumn("sender_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    // Nome exibido na bolha — do usuário Comercial resolvido no momento do envio, ou o nome que
    // o PreSales mandou no payload.
    .addColumn("sender_display_name", "text", (c) => c.notNull())
    // Pode ser null quando a mensagem é só anexo — nunca null E sem anexo (validado na camada
    // de serviço, não no banco).
    .addColumn("body", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("opportunity_messages_org_thread_created_idx")
    .on("opportunity_messages")
    .columns(["organization_id", "thread_id", "created_at"])
    .execute();

  await sql`alter table opportunity_messages enable row level security`.execute(db);
  await sql`alter table opportunity_messages force row level security`.execute(db);
  await sql`create policy opportunity_messages_select on opportunity_messages for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_messages_insert on opportunity_messages for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_messages_update on opportunity_messages for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_messages_delete on opportunity_messages for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on opportunity_messages to cmcrm_app`.execute(db);

  // --- opportunity_message_attachments -------------------------------------------------------
  await db.schema
    .createTable("opportunity_message_attachments")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("message_id", "uuid", (c) =>
      c.notNull().references("opportunity_messages.id").onDelete("cascade"),
    )
    .addColumn("file_name", "text", (c) => c.notNull())
    .addColumn("storage_key", "text", (c) => c.notNull())
    .addColumn("declared_mime_type", "text", (c) => c.notNull())
    .addColumn("detected_mime_type", "text")
    .addColumn("size_bytes", "bigint", (c) => c.notNull())
    // Gravado UMA VEZ no insert (calculado por `putObject`) — nunca reescrito depois por
    // nenhuma activity Temporal. Ver nota de bug no cabeçalho deste arquivo.
    .addColumn("checksum_sha256", "text")
    // 'processando' | 'limpo' | 'infectado' | 'falha'.
    .addColumn("status", "text", (c) => c.notNull().defaultTo("processando"))
    // 'clean' | 'infected' | 'error', null até o scan real rodar.
    .addColumn("scan_verdict", "text")
    .addColumn("error_message", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("opportunity_message_attachments_org_message_idx")
    .on("opportunity_message_attachments")
    .columns(["organization_id", "message_id"])
    .execute();

  await sql`alter table opportunity_message_attachments enable row level security`.execute(db);
  await sql`alter table opportunity_message_attachments force row level security`.execute(db);
  await sql`create policy opportunity_message_attachments_select on opportunity_message_attachments for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_message_attachments_insert on opportunity_message_attachments for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_message_attachments_update on opportunity_message_attachments for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy opportunity_message_attachments_delete on opportunity_message_attachments for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on opportunity_message_attachments to cmcrm_app`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("opportunity_message_attachments").execute();
  await db.schema.dropTable("opportunity_messages").execute();
  await db.schema.dropTable("opportunity_message_threads").execute();
}
