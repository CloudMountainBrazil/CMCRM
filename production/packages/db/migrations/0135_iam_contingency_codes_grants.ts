import { sql, type Kysely } from "kysely";

/**
 * F4 do CMIaM, C6 (19/11/2026) — códigos de contingência (CRM-...), liberação temporária e a
 * retenção de `iam_contingency_event`. Fontes: CMIaM `docs/02-contingencia.md` §8, §9 e §12;
 * `docs/04-modelo-de-dados.md` §13; plano F4, regras 1, 2 e 9.
 *
 * ## `iam_contingency_code`
 *
 * Os códigos de uso único que o CMIaM entrega em R17 (`contingency_codes: [{code_id, h}]`). O produto
 * guarda `HMAC-SHA-256(pepper, h)` em `code_mac` e DESCARTA o `h` (mesma disciplina do verificador).
 * `code_id` é o UUID v4 que o CMIaM gerou e que P06 devolve ao CMIaM: é ele que baixa o saldo.
 * Único por (`organization_id`, `code_mac`). O consumo é um UPDATE atômico
 * (`... WHERE code_mac = $1 AND used_at IS NULL RETURNING code_id`).
 *
 * ## `iam_temporary_access`
 *
 * A liberação temporária do administrador local (doc 02 §9). Local do produto: o CMIaM NÃO tem rota
 * para ela (regra 9 do plano). `code_mac` é o HMAC do `grant_code` e fica NULO até a aprovação
 * quando o alvo é administrador (`target_is_admin`): o CHECK `iam_temporary_access_code_check` diz que
 * só pode faltar `code_mac` quando o alvo é administrador, e `..._approver_check` que a aprovação
 * (segundo administrador) só existe com o código já gravado. O aprovador é diferente de quem libera
 * e do alvo; quem libera é diferente do alvo. `expires_at` vale para o código E para a pendência.
 *
 * ## `iam_contingency_event`
 *
 *  - `code_id`: o código consumido (P06 sempre o envia; CHECK para `contingency_code_used`);
 *  - a role `cmcrm_retention` ganha SELECT e DELETE (com policy por organização) para o job de
 *    retenção da regra 2: pendente NUNCA apaga por idade; confirmado apaga 90 dias após
 *    `reconciled_at`. A API (`cmcrm_app`) continua sem DELETE.
 */
const GRANT_TYPES = ["mfa_waiver", "no_credential"] as const;
const lista = (valores: readonly string[]) => sql.join(valores.map((v) => sql.lit(v)));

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
    .createTable("iam_contingency_code")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("code_id", "uuid", (c) => c.notNull())
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("code_mac", "bytea", (c) => c.notNull())
    .addColumn("pepper_id", "text", (c) => c.notNull())
    .addColumn("identity_epoch", "bigint", (c) => c.notNull())
    .addColumn("used_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("iam_contingency_code_pkey", ["organization_id", "code_id"])
    .addUniqueConstraint("iam_contingency_code_mac_key", ["organization_id", "code_mac"])
    .addCheckConstraint("iam_contingency_code_epoch_check", sql`identity_epoch >= 1`)
    .execute();
  await sql`create index iam_contingency_code_user_idx on iam_contingency_code (organization_id, local_user_id)`.execute(
    db,
  );
  await tenantPolicies(db, "iam_contingency_code");
  await sql`grant select, insert, update, delete on iam_contingency_code to cmcrm_app`.execute(db);

  await db.schema
    .createTable("iam_temporary_access")
    .addColumn("id", "uuid", (c) => c.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("grant_type", "text", (c) => c.notNull())
    .addColumn("granted_by_local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("second_approver_local_user_id", "uuid", (c) =>
      c.references("users.id").onDelete("cascade"),
    )
    .addColumn("target_is_admin", "boolean", (c) => c.notNull())
    .addColumn("code_mac", "bytea")
    .addColumn("pepper_id", "text")
    .addColumn("reason", "text", (c) => c.notNull())
    .addColumn("expires_at", "timestamptz", (c) => c.notNull())
    .addColumn("approved_at", "timestamptz")
    .addColumn("used_at", "timestamptz")
    .addColumn("revoked_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      "iam_temporary_access_type_check",
      sql`grant_type in (${lista(GRANT_TYPES)})`,
    )
    .addCheckConstraint(
      "iam_temporary_access_reason_check",
      sql`char_length(reason) between 10 and 500`,
    )
    .addCheckConstraint(
      "iam_temporary_access_self_check",
      sql`granted_by_local_user_id <> local_user_id`,
    )
    .addCheckConstraint(
      "iam_temporary_access_approver_check",
      sql`second_approver_local_user_id is null
          or (second_approver_local_user_id <> granted_by_local_user_id
              and second_approver_local_user_id <> local_user_id
              and target_is_admin
              and code_mac is not null
              and approved_at is not null)`,
    )
    .addCheckConstraint(
      "iam_temporary_access_code_check",
      sql`(code_mac is not null and pepper_id is not null) or (code_mac is null and pepper_id is null and target_is_admin)`,
    )
    .execute();
  await sql`create unique index iam_temporary_access_mac_key on iam_temporary_access (organization_id, code_mac) where code_mac is not null`.execute(
    db,
  );
  await sql`create index iam_temporary_access_user_idx on iam_temporary_access (organization_id, local_user_id)`.execute(
    db,
  );
  await sql`create index iam_temporary_access_rate_idx on iam_temporary_access (organization_id, granted_by_local_user_id, created_at)`.execute(
    db,
  );
  await tenantPolicies(db, "iam_temporary_access");
  await sql`grant select, insert, update, delete on iam_temporary_access to cmcrm_app`.execute(db);

  await sql`alter table iam_contingency_event add column code_id uuid`.execute(db);
  await sql`alter table iam_contingency_event add constraint iam_contingency_event_code_check check (kind <> 'contingency_code_used' or code_id is not null)`.execute(
    db,
  );
  await sql`create index iam_contingency_event_retention_idx on iam_contingency_event (organization_id, reconciled_at) where reconciled_at is not null`.execute(
    db,
  );
  await sql`grant select, delete on iam_contingency_event to cmcrm_retention`.execute(db);
  await sql`create policy iam_contingency_event_retention_select on iam_contingency_event for select to cmcrm_retention using (organization_id = current_org_id())`.execute(
    db,
  );
  await sql`create policy iam_contingency_event_retention_delete on iam_contingency_event for delete to cmcrm_retention using (organization_id = current_org_id())`.execute(
    db,
  );
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop policy if exists iam_contingency_event_retention_delete on iam_contingency_event`.execute(
    db,
  );
  await sql`drop policy if exists iam_contingency_event_retention_select on iam_contingency_event`.execute(
    db,
  );
  await sql`revoke select, delete on iam_contingency_event from cmcrm_retention`.execute(db);
  await sql`drop index if exists iam_contingency_event_retention_idx`.execute(db);
  await sql`alter table iam_contingency_event drop constraint if exists iam_contingency_event_code_check`.execute(
    db,
  );
  await sql`alter table iam_contingency_event drop column if exists code_id`.execute(db);
  await db.schema.dropTable("iam_temporary_access").ifExists().execute();
  await db.schema.dropTable("iam_contingency_code").ifExists().execute();
}
