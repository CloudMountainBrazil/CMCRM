import { sql, type Kysely } from "kysely";

/**
 * `POST /people/:id/companies` faz `ON CONFLICT ... DO UPDATE` de cargo, área, atual e tipo de
 * vínculo. A 0157 liberou só `title` e `department`: sem estas duas colunas o Postgres recusa a
 * instrução inteira ("permission denied"), mesmo sem conflito. A policy de UPDATE já existe (0157).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`grant update (is_current, link_type) on company_people to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`revoke update (is_current, link_type) on company_people from cmcrm_app`.execute(db);
}
