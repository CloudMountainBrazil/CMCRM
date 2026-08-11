import { Kysely, sql } from "kysely";

/**
 * Fase 12 (doc 12), extensão pedida pelo proprietário do produto ao validar a integração de
 * e-mail: "garanta que a interface de leitura consiga abrir todo tipo de e-mail, anexo, rich
 * text, HTML, etc." Achado real confirmado antes desta migration: `communication_messages`
 * só tinha `body` (texto puro) — `syncCustomEmailConnection` (imap-sync.ts) descartava
 * `parsed.html` e `parsed.attachments` inteiros, e o frontend (`CommunicationsPage.tsx`)
 * renderizava só `<p>{message.body}</p>`, nenhum suporte a HTML nem anexo.
 *
 * `body_html` guarda o HTML já SANITIZADO no servidor (sanitize-html, infra/temporal) antes de
 * chegar ao banco — nunca o HTML bruto do provedor (defesa em profundidade: mesmo que o
 * frontend tivesse um bug de sanitização, o dado em repouso já está limpo). `body` (texto
 * puro) continua sendo preenchido sempre, como fallback real quando não há HTML.
 *
 * `communication_message_attachments`: tabela própria (não JSON em `communication_messages`)
 * porque cada anexo precisa de estado individual de scan (mesma disciplina de segurança já
 * aplicada a `documents`, Fase 6 do Gate F — anexo de e-mail é conteúdo de origem EXTERNA não
 * confiável, mesmo raciocínio de nunca pular antivírus). Reaproveita o storage em filesystem
 * já usado por `documents` (`FILESYSTEM_STORAGE_ROOT`), chave prefixada por organização.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("communication_messages").addColumn("body_html", "text").execute();

  await db.schema
    .createTable("communication_message_attachments")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("communication_message_id", "uuid", (c) =>
      c.notNull().references("communication_messages.id").onDelete("cascade"),
    )
    .addColumn("file_name", "text", (c) => c.notNull())
    .addColumn("content_type", "text", (c) => c.notNull())
    .addColumn("size_bytes", "bigint", (c) => c.notNull())
    .addColumn("storage_key", "text", (c) => c.notNull())
    .addColumn("checksum_sha256", "text")
    // 'pendente' | 'limpo' | 'infectado' | 'erro' — mesmo vocabulário de scan_verdict de documents,
    // renomeado para o vocabulário de status (pendente = ainda não escaneado).
    .addColumn("scan_status", "text", (c) => c.notNull().defaultTo("pendente"))
    .addColumn("scan_error", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("communication_message_attachments_message_idx")
    .on("communication_message_attachments")
    .column("communication_message_id")
    .execute();

  await sql`alter table communication_message_attachments enable row level security`.execute(db);
  await sql`alter table communication_message_attachments force row level security`.execute(db);
  await sql`create policy communication_message_attachments_select on communication_message_attachments for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communication_message_attachments_insert on communication_message_attachments for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`
    create policy communication_message_attachments_update on communication_message_attachments for update
    using (organization_id = current_org_id())
    with check (organization_id = current_org_id())
  `.execute(db);
  await sql`create policy communication_message_attachments_delete on communication_message_attachments for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on communication_message_attachments to cmcrm_app`.execute(
    db,
  );

  // Worker de polling (imap-sync.ts) precisa gravar o anexo e atualizar o status de scan
  // dentro do mesmo ciclo de `withTenant()` por organização já usado para a mensagem — sem
  // policy de scheduler aqui porque a escrita já acontece dentro de `withTenant`, nunca antes.
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("communication_message_attachments").execute();
  await db.schema.alterTable("communication_messages").dropColumn("body_html").execute();
}
