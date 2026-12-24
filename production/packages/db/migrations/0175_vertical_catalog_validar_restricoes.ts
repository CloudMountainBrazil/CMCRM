import { sql, type Kysely } from "kysely";

/** Valida as três restrições que a 0174 cria como `not valid` em `opportunities`. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`alter table opportunities validate constraint opportunities_vertical_fkey`.execute(db);
  await sql`alter table opportunities validate constraint opportunities_subvertical_fkey`.execute(
    db,
  );
  await sql`alter table opportunities validate constraint opportunities_subvertical_exige_vertical`.execute(
    db,
  );
}

/** Nada a desfazer: a 0174 derruba as restrições junto com as colunas. */
export async function down(): Promise<void> {}
