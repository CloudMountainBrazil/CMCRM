import { sql, type Kysely } from "kysely";

/**
 * Fase 5 (doc 10 §3): módulo `communications`, dono das próprias tabelas (doc 10 §2 item 3).
 * Fila de comunicações real — substitui `Communication`/`ThreadMessage` de fixture do
 * protótipo. Modelo BYO por organização (ADR 0007 §10.3, Opção A — Cloud API oficial
 * direta, cada tenant com seu próprio Meta App/WABA): `organizations.whatsapp_phone_number_id`
 * é o único mecanismo real de resolução de tenant a partir de um payload de webhook — a Meta
 * não inclui nenhum identificador do CMCRM no payload, só `phone_number_id`/`waba_id` do lado
 * dela (`entry[].changes[].value.metadata.phone_number_id`).
 *
 * Achado de escopo registrado aqui (não corrigido, fora do que esta fase pode provar sem
 * credencial real): não existe ainda um cofre de credencial por tenant (`ai-agents`/billing
 * territory, Fase 10/12) — `META_ACCESS_TOKEN`/`META_APP_SECRET`/etc. continuam vindo de env
 * global (mesmo padrão do Spike 7), válido para a topologia atual (1 organização por
 * instalação dedicada, doc 10 §2 item 2/ADR 0012), documentado como limitação a endereçar
 * quando o modelo SaaS multi-tenant real existir (mesmo adiamento já registrado na Fase 1,
 * doc 10 §6 v1.2 item 7, para o domínio único por organization no Keycloak).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("whatsapp_phone_number_id", "text")
    .addColumn("whatsapp_business_account_id", "text")
    .execute();
  await db.schema
    .createIndex("organizations_whatsapp_phone_number_id_idx")
    .on("organizations")
    .column("whatsapp_phone_number_id")
    .unique()
    .where("whatsapp_phone_number_id", "is not", null)
    .execute();

  // Achado real desta fase (só reproduzível chamando o endpoint de verdade, não no
  // typecheck): `cmcrm_app` só tinha GRANT SELECT em `organizations` desde a Fase 1 (a
  // tabela era só-leitura do ponto de vista do app de negócio — `AdminOrganizationPage`
  // nunca escreveu nela, "Gerenciado pelo CMSaaS", achado 10 da Fase 1). `PATCH
  // /organizations/me/whatsapp-config` é o primeiro UPDATE real de `organizations` a partir
  // do app de negócio — sem isto, falha em runtime com "permission denied for table
  // organizations" (42501), mesma classe de achado do padrão `.returning()` sob pool
  // restrito já registrado nas Fases 1/3, agora do lado de UPDATE em vez de INSERT.
  await sql`create policy organizations_update_self on organizations for update to cmcrm_app using (id = current_org_id()) with check (id = current_org_id())`.execute(
    db,
  );
  await sql`grant update on organizations to cmcrm_app`.execute(db);

  // --- communications (thread) --------------------------------------------------------------
  await db.schema
    .createTable("communications")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    // 'whatsapp' — único canal desta fase (doc 10 §3 Fase 5); e-mail/outros ficam para a
    // Fase 7 (doc 10 §4, dependência "7 depende de 5 — e-mail alimenta a mesma fila").
    .addColumn("channel", "text", (c) => c.notNull().defaultTo("whatsapp"))
    .addColumn("contact_phone", "text", (c) => c.notNull())
    .addColumn("contact_name", "text")
    // 'aguardando_humano' | 'em_atendimento' | 'resolvida'. Roteamento automático por IA
    // (Agente de Atendimento Inicial, ADR 0007 §4.3) fica para quando `ai-agents` (Fase 10)
    // existir de verdade em produção — mensagem inbound entra direto em
    // 'aguardando_humano' nesta fase (decisão registrada, doc 10 §6 v1.7).
    .addColumn("status", "text", (c) => c.notNull().defaultTo("aguardando_humano"))
    .addColumn("company_id", "uuid", (c) => c.references("companies.id").onDelete("set null"))
    .addColumn("opportunity_id", "uuid", (c) =>
      c.references("opportunities.id").onDelete("set null"),
    )
    .addColumn("person_id", "uuid", (c) => c.references("people.id").onDelete("set null"))
    .addColumn("assignee_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("created_by_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("last_message_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("last_message_preview", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("communications_org_channel_phone_idx")
    .on("communications")
    .columns(["organization_id", "channel", "contact_phone"])
    .execute();
  await db.schema
    .createIndex("communications_org_status_idx")
    .on("communications")
    .columns(["organization_id", "status"])
    .execute();
  await db.schema
    .createIndex("communications_org_assignee_idx")
    .on("communications")
    .columns(["organization_id", "assignee_user_id"])
    .execute();
  await db.schema
    .createIndex("communications_org_last_message_idx")
    .on("communications")
    .columns(["organization_id", "last_message_at"])
    .execute();

  await sql`create trigger communications_set_updated_at before update on communications for each row execute function set_updated_at()`.execute(
    db,
  );
  await sql`alter table communications enable row level security`.execute(db);
  await sql`alter table communications force row level security`.execute(db);
  await sql`create policy communications_select on communications for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communications_insert on communications for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communications_update on communications for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communications_delete on communications for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on communications to cmcrm_app`.execute(db);

  // --- communication_messages ----------------------------------------------------------------
  await db.schema
    .createTable("communication_messages")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("communication_id", "uuid", (c) =>
      c.notNull().references("communications.id").onDelete("cascade"),
    )
    // 'inbound' | 'outbound'.
    .addColumn("direction", "text", (c) => c.notNull())
    // 'text' | 'template' | 'media' | 'note' (nota interna, nunca sai pro WhatsApp).
    .addColumn("kind", "text", (c) => c.notNull().defaultTo("text"))
    .addColumn("body", "text")
    // Id real da Graph API (`messages[0].id` no envio, `messages[].id` no webhook) — chave de
    // idempotência real contra reentrega do webhook da Meta (ADR 0007 §4.4, retry).
    .addColumn("wa_message_id", "text")
    // 'pending' | 'sent' | 'delivered' | 'read' | 'failed' — null para inbound/note.
    .addColumn("delivery_status", "text")
    .addColumn("author_user_id", "uuid", (c) => c.references("users.id").onDelete("set null"))
    .addColumn("sent_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("communication_messages_org_comm_sent_idx")
    .on("communication_messages")
    .columns(["organization_id", "communication_id", "sent_at"])
    .execute();
  await db.schema
    .createIndex("communication_messages_wa_message_id_idx")
    .on("communication_messages")
    .column("wa_message_id")
    .unique()
    .where("wa_message_id", "is not", null)
    .execute();

  await sql`alter table communication_messages enable row level security`.execute(db);
  await sql`alter table communication_messages force row level security`.execute(db);
  await sql`create policy communication_messages_select on communication_messages for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communication_messages_insert on communication_messages for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communication_messages_update on communication_messages for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy communication_messages_delete on communication_messages for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on communication_messages to cmcrm_app`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("communication_messages").execute();
  await db.schema.dropTable("communications").execute();
  await sql`revoke update on organizations from cmcrm_app`.execute(db);
  await sql`drop policy if exists organizations_update_self on organizations`.execute(db);
  await db.schema
    .alterTable("organizations")
    .dropColumn("whatsapp_phone_number_id")
    .dropColumn("whatsapp_business_account_id")
    .execute();
}
