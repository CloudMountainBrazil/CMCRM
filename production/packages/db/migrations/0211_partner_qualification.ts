import { sql, type Kysely } from "kysely";

/**
 * R4-8.2 (parecer de 30/12/2026): qualificação societária tem campo, fonte e data próprios e nunca
 * vira cargo; `title_reviewed_at` marca o cargo que uma pessoa escreveu ou apagou, para a consulta
 * automática não desfazer. Só aditiva: cargo já gravado não é tocado.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`alter table company_people
    add column partner_qualification text,
    add column partner_qualification_source text,
    add column partner_qualification_at timestamptz`.execute(db);
  await sql`grant update (partner_qualification, partner_qualification_source, partner_qualification_at) on company_people to cmcrm_app`.execute(
    db,
  );
  await sql`alter table people add column title_reviewed_at timestamptz`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table people drop column title_reviewed_at`.execute(db);
  await sql`alter table company_people
    drop column partner_qualification,
    drop column partner_qualification_source,
    drop column partner_qualification_at`.execute(db);
}
