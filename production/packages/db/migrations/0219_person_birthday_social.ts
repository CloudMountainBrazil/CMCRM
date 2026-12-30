import { sql, type Kysely } from "kysely";

/**
 * R4-3-007: nascimento pode ser só dia e mês (`birth_date` continua para a data completa, nunca com
 * ano inventado), lembrete que se liga e se cancela e outras redes da pessoa. Só de acréscimo.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`
    alter table people
      add column birth_day smallint,
      add column birth_month smallint,
      add column birthday_reminder boolean not null default false,
      add column social_links text[] not null default '{}',
      add constraint people_nascimento_dia_mes check (
        (birth_day is null and birth_month is null)
        or (birth_day between 1 and 31 and birth_month between 1 and 12)
      )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table people
      drop constraint if exists people_nascimento_dia_mes,
      drop column if exists birth_day,
      drop column if exists birth_month,
      drop column if exists birthday_reminder,
      drop column if exists social_links
  `.execute(db);
}
