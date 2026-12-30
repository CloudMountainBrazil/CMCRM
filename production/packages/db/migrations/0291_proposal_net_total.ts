import { sql, type Kysely } from "kysely";

/**
 * R2-07: total sem tributos, CBS e IBS que o CMPCP manda junto da proposta, na moeda dela.
 * Só acrescenta; custo e margem continuam fora.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table proposals
    add column net_total_value numeric(14,2) check (net_total_value >= 0),
    add column cbs_value numeric(14,2) check (cbs_value >= 0),
    add column ibs_value numeric(14,2) check (ibs_value >= 0)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table proposals drop column net_total_value, drop column cbs_value,
    drop column ibs_value`.execute(db);
}
