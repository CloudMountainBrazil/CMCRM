import { sql, type Kysely } from "kysely";

/** Valida as duas restrições que a 0163 cria como `not valid` em `opportunities`. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table opportunities validate constraint opportunities_origin_opportunity_id_fkey`.execute(
    db,
  );
  await sql`alter table opportunities validate constraint opportunities_kind_check`.execute(db);
}

/** Nada a desfazer: a 0163 derruba as restrições junto com as colunas. */
export async function down(): Promise<void> {}
