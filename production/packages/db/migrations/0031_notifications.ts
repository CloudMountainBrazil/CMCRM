import { Kysely, sql } from "kysely";

/**
 * Fase 21 (doc 12 §3, Tema 8, Parte B) — sino de notificações real, substitui `const
 * NOTIFICATIONS = [...]` hardcoded em `Topbar.tsx`. Dona: módulo novo `notifications` (doc 10
 * §2 item 3). 4 fontes reais decididas no plano (aprovações pendentes, `sla_events` reais,
 * comunicação inbound nova, sincronização de integração concluída/falhou) escrevem aqui via
 * INSERT direto — de `apps/api` (via `NotificationsService`, quando há DI) e de
 * `infra/temporal` (Kysely direto na mesma trx que já grava o evento de origem, mesmo padrão
 * já usado por `sla_events`/`tasks`/`ai_runs`/`copilot_messages` a partir de uma Activity,
 * processo separado sem acesso ao container do NestJS).
 *
 * `user_id` é sempre um destinatário resolvido no momento da criação (nunca um grupo/role
 * dinâmico persistido) — decisão de recorte registrada no doc 12 §3 Fase 21: como nenhuma das
 * 4 fontes tem hoje um "aprovador"/"responsável pela integração" formal e único, o recipiente
 * é o dono real mais próximo disponível (dono da oportunidade para `sla`, usuário conectado
 * para `integracao_sync`, responsável da thread para `comunicacao_inbound`) com fallback para
 * todo `org_admin` do tenant quando não há um dono individual — nunca um SELECT amplo sem
 * filtro de destinatário.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("notifications")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("user_id", "uuid", (c) => c.notNull().references("users.id").onDelete("cascade"))
    // 'aprovacao_pendente' | 'sla' | 'comunicacao_inbound' | 'integracao_sync'.
    .addColumn("kind", "text", (c) => c.notNull())
    .addColumn("title", "text", (c) => c.notNull())
    .addColumn("body", "text")
    // Rota real do frontend (ex. `/app/opportunities?q=...`) — sempre resolvida na criação,
    // nunca calculada no clique (evita duplicar a lógica de roteamento em dois lugares).
    .addColumn("route", "text", (c) => c.notNull())
    .addColumn("source_table", "text")
    .addColumn("source_id", "uuid")
    .addColumn("read_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createIndex("notifications_org_user_created_idx")
    .on("notifications")
    .columns(["organization_id", "user_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("notifications_org_user_unread_idx")
    .on("notifications")
    .columns(["organization_id", "user_id", "read_at"])
    .execute();

  await sql`alter table notifications enable row level security`.execute(db);
  await sql`alter table notifications force row level security`.execute(db);
  await sql`create policy notifications_select on notifications for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy notifications_insert on notifications for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy notifications_update on notifications for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`grant select, insert, update on notifications to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("notifications").execute();
}
