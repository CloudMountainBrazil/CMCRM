import { sql, type Kysely } from "kysely";

/** Valida as duas restrições que a 0176 cria como `not valid` em `automation_rules`. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table automation_rules validate constraint automation_rules_trigger_type_ck`.execute(
    db,
  );
  await sql`alter table automation_rules validate constraint automation_rules_trigger_date_ck`.execute(
    db,
  );
}

/** Nada a desfazer: a volta da 0176 derruba as restrições. */
export async function down(): Promise<void> {}
