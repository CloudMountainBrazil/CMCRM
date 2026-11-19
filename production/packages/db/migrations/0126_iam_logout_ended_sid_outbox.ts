import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, M3-2 (19/11/2026) — a SAÍDA GLOBAL (CMIaM `docs/01-protocolo-oidc.md` §8, D-3).
 *
 * Duas tabelas, ambas por organização, ambas com a RLS do padrão da 0123 (`current_org_id()`):
 *
 * **`iam_ended_sid`** — a lista dos `sid` centrais já encerrados. O `backchannel-logout` grava aqui
 * ANTES de revogar as sessões; o `callback` (M3-1) confere a lista ao terminar de criar a sessão
 * (V15 e a corrida do doc 01 §8, passo 7): saída que chegou antes de a sessão existir derruba a
 * sessão recém-criada em vez de ser esquecida. `retain_until` é folga de limpeza, não regra: o
 * CMIaM já recusa o `code` de um `sid` encerrado, então a lista só precisa cobrir a janela da
 * corrida (30 dias é largo de propósito; a varredura apaga o que passou).
 *
 * **`iam_logout_outbox`** — o aviso ao `end-session` do CMIaM. O logout local apaga a sessão
 * ANTES de qualquer rede e só então enfileira aqui; quem repete é o drenador (backoff crescente,
 * até `expires_at` = 24 h depois). Uma linha por `sid` central (`unique (organization_id,
 * cmiam_sid)`): sair duas vezes, ou de duas abas do mesmo login, não manda dois avisos. Guarda só
 * o `sid` (identificador opaco do CMIaM) e códigos de falha — nunca corpo de resposta, nunca nome
 * nem e-mail.
 *
 * O drenador roda sem sessão de usuário, então precisa descobrir QUAIS organizações têm aviso
 * pendente antes de entrar em cada uma: `iam_logout_outbox_select_scheduler` (SELECT apenas,
 * `app.is_scheduler`), no mesmo idioma de `organizations_select_scheduler` (0005) e na allowlist
 * de `with-scheduler-allowlist.spec.ts`. O call site seleciona só `organization_id`; toda leitura
 * e escrita de linha acontece depois, dentro de `withTenant()` da organização.
 *
 * `cmcrm_app` não é dono das tabelas e a RLS é FORÇADA; nenhum grant novo a roles do comando local.
 */
async function tenantPolicies(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`alter table ${sql.id(table)} enable row level security`.execute(db);
  await sql`alter table ${sql.id(table)} force row level security`.execute(db);
  await sql`create policy ${sql.id(table + "_select")} on ${sql.id(table)} for select using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_insert")} on ${sql.id(table)} for insert with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_update")} on ${sql.id(table)} for update using (organization_id = current_org_id()) with check (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy ${sql.id(table + "_delete")} on ${sql.id(table)} for delete using (organization_id = current_org_id())`.execute(
    db,
  );
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("iam_ended_sid")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("sid", "text", (c) => c.notNull())
    .addColumn("ended_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("retain_until", "timestamptz", (c) =>
      c.notNull().defaultTo(sql`now() + interval '30 days'`),
    )
    .addPrimaryKeyConstraint("iam_ended_sid_pkey", ["organization_id", "sid"])
    .execute();
  await sql`create index iam_ended_sid_retain_idx on iam_ended_sid (retain_until)`.execute(db);
  await tenantPolicies(db, "iam_ended_sid");
  await sql`grant select, insert, delete on iam_ended_sid to cmcrm_app`.execute(db);

  await db.schema
    .createTable("iam_logout_outbox")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("cmiam_sid", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull().defaultTo("pending"))
    .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("next_attempt_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    /** Fim da repetição: criação + 24 h. Passou disso sem 204, vira `expired` e o log alerta. */
    .addColumn("expires_at", "timestamptz", (c) =>
      c.notNull().defaultTo(sql`now() + interval '24 hours'`),
    )
    /** Só um código curto (`http_503`, `transport`, `tls`): nunca corpo de resposta. */
    .addColumn("last_error", "text")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("completed_at", "timestamptz")
    .addUniqueConstraint("iam_logout_outbox_sid_uq", ["organization_id", "cmiam_sid"])
    .addCheckConstraint(
      "iam_logout_outbox_status_check",
      sql`status in ('pending', 'done', 'expired')`,
    )
    .execute();
  await sql`create index iam_logout_outbox_due_idx on iam_logout_outbox (next_attempt_at) where status = 'pending'`.execute(
    db,
  );
  await tenantPolicies(db, "iam_logout_outbox");
  await sql`create policy iam_logout_outbox_select_scheduler on iam_logout_outbox for select using (current_setting('app.is_scheduler', true) = 'true')`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on iam_logout_outbox to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("iam_logout_outbox").ifExists().execute();
  await db.schema.dropTable("iam_ended_sid").ifExists().execute();
}
