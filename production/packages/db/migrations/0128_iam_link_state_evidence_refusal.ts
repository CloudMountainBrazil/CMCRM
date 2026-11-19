import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, C-1 (19/11/2026) — a CONTINGÊNCIA, parte 1: sonda, estado e feed (CMIaM
 * `docs/02-contingencia.md` §3.3, §3.5 e §5; `docs/04-modelo-de-dados.md`).
 *
 * Três tabelas, todas por organização, todas com a RLS do padrão da 0123/0126
 * (`current_org_id()`, FORÇADA):
 *
 * **`iam_link_state`** — o estado da ligação com o CMIaM, UMA linha por organização. É o
 * `LinkSnapshot` do SDK (`@cmiam/product-sdk`, `reduce`) gravado campo a campo, mais o cursor do
 * feed P05 e o relógio do último feed. Sobrevive a reinício: o sondador relê daqui, nunca da
 * memória. Linha ausente vale `NORMAL` (a organização que nunca foi sondada). Quem escreve é o
 * sondador, dentro da API (`cmcrm_app`), e o comando local `cmiam-contingency declare|end`
 * (`cmcrm_iam_admin`); as duas escritas passam por `SELECT ... FOR UPDATE` da linha.
 *
 * **`iam_availability_evidence`** — uma linha por MUDANÇA DE ESTADO (a sonda a cada 10 s que não
 * muda nada não grava, senão a tabela cresceria 8.640 linhas por dia). Guarda classe, motivo
 * técnico (`ECONNREFUSED`, `pin_mismatch` etc.), duração, `kid` e `nonce_hash` quando houver,
 * estado anterior e novo e a contagem de falhas. Nunca corpo de resposta. Toda entrada por
 * verificador (C-2a) referencia um `evidence_id`.
 *
 * **`iam_refusal_ledger`** — o livro das recusas DURÁVEIS de pessoa vindas do feed P05
 * (`refusal_set`; `refusal_cleared` carimba `cleared_at`). Só código de recusa e ids: nada de
 * nome nem e-mail. O administrador local não apaga linha: nenhum papel recebe `delete`.
 * `unique (organization_id, event_id)` torna a aplicação do feed idempotente.
 *
 * `cmcrm_app` não é dono das tabelas e a RLS é forçada. O comando local recebe só o que usa:
 * ler e escrever o estado, gravar evidência e ler o livro; mais `insert` em `notifications`, para
 * o alerta crítico da declaração manual (doc 02 §3.4) chegar ao sino sem passar pela API.
 */
const LINK_STATES = [
  "NORMAL",
  "DEGRADING",
  "CONTINGENCY",
  "RECOVERING",
  "ANOMALY",
  "DECLARED",
  "SERVICE_REFUSED",
] as const;
const PROBE_CLASSES = ["available", "unavailable", "anomaly", "service_refused"] as const;
const REFUSAL_CODES = [
  "person_suspended",
  "person_disabled",
  "product_access_revoked",
  "link_revoked",
  "credential_compromised",
] as const;

const lista = (valores: readonly string[]) => sql.raw(valores.map((v) => `'${v}'`).join(", "));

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
}

export async function up(db: Kysely<unknown>): Promise<void> {
  // --- iam_link_state ------------------------------------------------------------------------
  await db.schema
    .createTable("iam_link_state")
    .addColumn("organization_id", "uuid", (c) =>
      c.primaryKey().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("state", "text", (c) => c.notNull().defaultTo("NORMAL"))
    .addColumn("since", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    /** `unavailable` seguidas em `DEGRADING`. */
    .addColumn("consecutive_failures", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("first_failure_at", "timestamptz")
    /** `available` seguidas em `RECOVERING` e em `ANOMALY`. */
    .addColumn("available_streak", "integer", (c) => c.notNull().defaultTo(0))
    /** `service_refused` seguidas em `ANOMALY`. */
    .addColumn("refused_streak", "integer", (c) => c.notNull().defaultTo(0))
    /** Já houve `available` desde o pareamento; sem isso a contingência não abre. */
    .addColumn("ever_available", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("pending_items", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("reconciliation_confirmed", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("declared_since", "timestamptz")
    .addColumn("declared_until", "timestamptz")
    /** Tempo de declaração já gasto neste incidente (ms), fora do período corrente. Teto: 240 min. */
    .addColumn("declared_used_ms", "bigint", (c) => c.notNull().defaultTo(0))
    .addColumn("last_available_at", "timestamptz")
    .addColumn("last_probe_at", "timestamptz")
    /** Classe e motivo da última sonda; só códigos curtos, nunca corpo de resposta. */
    .addColumn("last_probe_class", "text")
    .addColumn("last_probe_reason", "text")
    /** Maior `seq` de P05 já aplicado, em texto decimal (bigint não cabe com segurança em JSON). */
    .addColumn("security_cursor", "text", (c) => c.notNull().defaultTo("0"))
    .addColumn("last_feed_at", "timestamptz")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addCheckConstraint("iam_link_state_state_check", sql`state in (${lista(LINK_STATES)})`)
    .addCheckConstraint(
      "iam_link_state_probe_class_check",
      sql`last_probe_class is null or last_probe_class in (${lista(PROBE_CLASSES)})`,
    )
    .addCheckConstraint(
      "iam_link_state_cursor_check",
      sql`security_cursor ~ '^(0|[1-9][0-9]{0,18})$'`,
    )
    .addCheckConstraint(
      "iam_link_state_counters_check",
      sql`consecutive_failures >= 0 and available_streak >= 0 and refused_streak >= 0 and pending_items >= 0 and declared_used_ms >= 0`,
    )
    .execute();
  await tenantPolicies(db, "iam_link_state");
  await sql`grant select, insert, update on iam_link_state to cmcrm_app`.execute(db);
  await sql`grant select, insert, update on iam_link_state to cmcrm_iam_admin`.execute(db);

  // --- iam_availability_evidence -------------------------------------------------------------
  await db.schema
    .createTable("iam_availability_evidence")
    .addColumn("evidence_id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("observed_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    /** Classe da sonda; nula quando a mudança veio de declaração manual ou de reconciliação. */
    .addColumn("class", "text")
    /** Motivo técnico curto (`ECONNREFUSED`, `pin_mismatch`...) ou a causa da transição. */
    .addColumn("reason", "text", (c) => c.notNull())
    .addColumn("duration_ms", "integer")
    .addColumn("kid", "text")
    .addColumn("nonce_hash", "text")
    .addColumn("state_from", "text", (c) => c.notNull())
    .addColumn("state_to", "text", (c) => c.notNull())
    .addColumn("failure_count", "integer", (c) => c.notNull().defaultTo(0))
    .addCheckConstraint(
      "iam_availability_evidence_class_check",
      sql`class is null or class in (${lista(PROBE_CLASSES)})`,
    )
    .addCheckConstraint(
      "iam_availability_evidence_states_check",
      sql`state_from in (${lista(LINK_STATES)}) and state_to in (${lista(LINK_STATES)})`,
    )
    .execute();
  await sql`create index iam_availability_evidence_org_idx on iam_availability_evidence (organization_id, observed_at desc)`.execute(
    db,
  );
  await tenantPolicies(db, "iam_availability_evidence");
  await sql`grant select, insert on iam_availability_evidence to cmcrm_app`.execute(db);
  await sql`grant select, insert on iam_availability_evidence to cmcrm_iam_admin`.execute(db);

  // --- iam_refusal_ledger --------------------------------------------------------------------
  await db.schema
    .createTable("iam_refusal_ledger")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("external_id", "uuid", (c) => c.notNull())
    .addColumn("refusal_code", "text", (c) => c.notNull())
    .addColumn("identity_epoch", "bigint", (c) => c.notNull())
    /** `event_id` do feed P05: a aplicação é idempotente por ele. */
    .addColumn("event_id", "text", (c) => c.notNull())
    .addColumn("set_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("cleared_at", "timestamptz")
    .addUniqueConstraint("iam_refusal_ledger_event_uq", ["organization_id", "event_id"])
    .addCheckConstraint(
      "iam_refusal_ledger_code_check",
      sql`refusal_code in (${lista(REFUSAL_CODES)})`,
    )
    .execute();
  await sql`create index iam_refusal_ledger_open_idx on iam_refusal_ledger (organization_id, local_user_id) where cleared_at is null`.execute(
    db,
  );
  await tenantPolicies(db, "iam_refusal_ledger");
  await sql`grant select, insert, update on iam_refusal_ledger to cmcrm_app`.execute(db);
  await sql`grant select on iam_refusal_ledger to cmcrm_iam_admin`.execute(db);

  // Alerta crítico da declaração manual (doc 02 §3.4): o comando local grava no sino sem a API.
  await sql`grant insert on notifications to cmcrm_iam_admin`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`revoke insert on notifications from cmcrm_iam_admin`.execute(db);
  await db.schema.dropTable("iam_refusal_ledger").ifExists().execute();
  await db.schema.dropTable("iam_availability_evidence").ifExists().execute();
  await db.schema.dropTable("iam_link_state").ifExists().execute();
}
