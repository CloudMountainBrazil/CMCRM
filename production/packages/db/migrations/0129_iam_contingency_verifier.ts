import { sql, type Kysely } from "kysely";

/**
 * F3 do CMIaM, C-2a (19/11/2026) — o verificador de contingência (R17) e a sessão limitada.
 * Fontes: CMIaM `docs/02-contingencia.md` §6, §7 e §11; `docs/04-modelo-de-dados.md` §13.
 *
 * ## `iam_contingency_credential`
 *
 * O material que R17 entrega, UMA linha por conta (PK `organization_id` + `local_user_id`),
 * separada de `users.password_hash` de propósito: o hash local nunca é escrito nem aceito neste
 * fluxo. Guarda só `verifier_mac = HMAC-SHA-256(pepper, h)`; o `h` do scrypt é descartado na
 * entrada e o pepper vive em arquivo (modo 600), nunca no banco. Sem o pepper o dump do banco não
 * permite testar senha nenhuma. `pepper_id` diz com qual pepper o valor foi calculado (podem
 * coexistir dois). `expires_at` é obrigatório: o verificador SEMPRE tem validade finita.
 * `mfa_required` acompanha o item de R17: sem os códigos de contingência (F4) o login recusa a
 * conta que exige MFA em vez de abri-la sem o segundo fator.
 *
 * ## `iam_contingency_limit`
 *
 * Os contadores do doc 02 §6 NO POSTGRES, porque o limitador do login é por processo. Janela fixa
 * por (`scope`, `key`): `ip` (tentativas), `identifier` (falhas) e `global` (falhas por organização).
 * `key` do identificador é o SHA-256 do e-mail normalizado, nunca o e-mail. Sem `organization_id`
 * e sem RLS (como `user_sessions`): o identificador é resolvido ANTES de a organização ser
 * conhecida, e a tabela só guarda hash, IP e contagem. Fica fora do export do tenant.
 *
 * ## `user_sessions`
 *
 * `auth_method` ('cmiam_contingency' na sessão aberta pelo verificador; nulo no login de sempre) e
 * `contingency_event_id` (o evento de login de contingência que a originou). `expires_at` já
 * existe: a sessão limitada só grava um valor menor nele. `cmiam_sid` veio na 0124.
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
    .createTable("iam_contingency_credential")
    .addColumn("organization_id", "uuid", (c) =>
      c.notNull().references("organizations.id").onDelete("cascade"),
    )
    .addColumn("local_user_id", "uuid", (c) =>
      c.notNull().references("users.id").onDelete("cascade"),
    )
    .addColumn("alg", "text", (c) => c.notNull())
    .addColumn("salt", "bytea", (c) => c.notNull())
    .addColumn("verifier_mac", "bytea", (c) => c.notNull())
    .addColumn("pepper_id", "text", (c) => c.notNull())
    .addColumn("identity_epoch", "bigint", (c) => c.notNull())
    .addColumn("mfa_required", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("issued_at", "timestamptz", (c) => c.notNull())
    .addColumn("expires_at", "timestamptz", (c) => c.notNull())
    .addColumn("last_used_at", "timestamptz")
    .addColumn("updated_at", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint("iam_contingency_credential_pkey", [
      "organization_id",
      "local_user_id",
    ])
    .addCheckConstraint("iam_contingency_credential_alg_check", sql`alg = 'scrypt-n17-r8-p1-v1'`)
    .addCheckConstraint("iam_contingency_credential_epoch_check", sql`identity_epoch >= 1`)
    .addCheckConstraint("iam_contingency_credential_window_check", sql`expires_at > issued_at`)
    .execute();
  await tenantPolicies(db, "iam_contingency_credential");
  await sql`grant select, insert, update, delete on iam_contingency_credential to cmcrm_app`.execute(
    db,
  );

  await db.schema
    .createTable("iam_contingency_limit")
    .addColumn("scope", "text", (c) => c.notNull())
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("window_start", "timestamptz", (c) => c.notNull().defaultTo(sql`now()`))
    .addColumn("count", "integer", (c) => c.notNull())
    .addPrimaryKeyConstraint("iam_contingency_limit_pkey", ["scope", "key"])
    .addCheckConstraint(
      "iam_contingency_limit_scope_check",
      sql`scope in ('ip', 'identifier', 'global')`,
    )
    .execute();
  await sql`create index iam_contingency_limit_window_idx on iam_contingency_limit (window_start)`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on iam_contingency_limit to cmcrm_app`.execute(db);

  await db.schema
    .alterTable("user_sessions")
    .addColumn("auth_method", "text")
    .addColumn("contingency_event_id", "uuid")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("user_sessions")
    .dropColumn("contingency_event_id")
    .dropColumn("auth_method")
    .execute();
  await db.schema.dropTable("iam_contingency_limit").execute();
  await db.schema.dropTable("iam_contingency_credential").execute();
}
