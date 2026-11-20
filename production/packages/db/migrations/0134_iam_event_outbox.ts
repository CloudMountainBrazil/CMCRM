import { sql, type Kysely } from "kysely";

/**
 * F4 do CMIaM, C5 (19/11/2026) — `iam_event_outbox`: os eventos do produto para o CMIaM (P07,
 * CMIaM `docs/03-api-de-maquina.md` §P07 e `docs/04` §7).
 *
 * `local_deactivation` (desligamento feito por um administrador DESTE produto) e `local_erasure`
 * (eliminação local de dados pessoais) são gravados na MESMA transação do efeito: sem a linha não
 * existe o efeito, e sem o efeito não existe a linha. Quem entrega é o drenador
 * (`CmiamProductEventsService`), em lote e com `event_id` único; entregar de novo é seguro (o CMIaM
 * responde `unchanged`). P07 só ANTECIPA: R08 e R10 seguem como fonte de verdade, então um evento
 * que expira sem entrega não barra nada.
 *
 * `cleared_at` é o fim da vida de um `local_deactivation` como "origem do desligamento": quando a
 * conta é reativada (localmente ou por R03) a linha é marcada. `reactivateUser` apaga
 * `deactivated_by_user_id` e `deactivation_reason`, então é ESTA tabela que diz, na reativação por
 * R03, que a conta tinha sido desligada por um humano local (doc 03, "Reativação"). A varredura só
 * apaga `local_deactivation` enviado quando já está encerrado.
 *
 * Só ids e códigos em `payload` (doc 04 §7): nada de nome, e-mail nem o texto livre do motivo.
 * `local_user_id` NÃO tem FK: a linha de `users` sobrevive à eliminação, e o evento de eliminação
 * precisa sobreviver a qualquer limpeza da conta.
 */
const TIPOS = ["local_deactivation", "local_erasure", "catalog_changed"] as const;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("iam_event_outbox")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("event_id", "uuid", (c) => c.notNull().defaultTo(sql`gen_random_uuid()`))
    .addColumn("event_type", "text", (c) => c.notNull())
    .addColumn("local_user_id", "uuid")
    .addColumn("actor_local_user_id", "uuid")
    .addColumn("occurred_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("payload", "jsonb", (c) => c.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("next_attempt_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("sent_at", "timestamptz")
    /** Só um código curto (`http_503`, `transport`, `tls`): nunca corpo de resposta. */
    .addColumn("last_error", "text")
    .addColumn("cleared_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint("iam_event_outbox_event_uq", ["organization_id", "event_id"])
    .addCheckConstraint(
      "iam_event_outbox_type_check",
      sql`event_type in (${sql.join(TIPOS.map((t) => sql.lit(t)))})`,
    )
    .addCheckConstraint(
      "iam_event_outbox_user_check",
      sql`event_type = 'catalog_changed' or local_user_id is not null`,
    )
    .execute();
  await sql`create index iam_event_outbox_due_idx on iam_event_outbox (next_attempt_at) where sent_at is null`.execute(
    db,
  );
  await sql`create index iam_event_outbox_user_idx on iam_event_outbox (organization_id, local_user_id, event_type) where cleared_at is null`.execute(
    db,
  );

  await sql`alter table iam_event_outbox enable row level security`.execute(db);
  await sql`alter table iam_event_outbox force row level security`.execute(db);
  await sql`create policy iam_event_outbox_select on iam_event_outbox for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_event_outbox_insert on iam_event_outbox for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_event_outbox_update on iam_event_outbox for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_event_outbox_delete on iam_event_outbox for delete using (organization_id = current_org_id())`.execute(
    db,
  );
  // O drenador roda sem sessão de usuário: descobre as organizações com evento devido (SELECT só).
  await sql`create policy iam_event_outbox_select_scheduler on iam_event_outbox for select using (current_setting('app.is_scheduler', true) = 'true')`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on iam_event_outbox to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("iam_event_outbox").ifExists().execute();
}
