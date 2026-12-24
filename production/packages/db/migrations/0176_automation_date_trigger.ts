import { sql, type Kysely } from "kysely";

/**
 * "Quando chegar a data": quarto tipo de gatilho (`chegar_data`), o deslocamento em dias e o
 * instante desde o qual a regra vale. Só acrescenta; o código anterior ignora as colunas. As
 * restrições entram `not valid` e a 0177 as valida.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`set local lock_timeout = '5s'`.execute(db);
  await sql`set local statement_timeout = '5min'`.execute(db);
  await sql`
    alter table automation_rules
      add column trigger_days bigint,
      add column trigger_activated_at timestamptz
  `.execute(db);
  // Exceção só desta instrução (decisão do dono de 24/12/2026): troca o CHECK por um mais amplo,
  // e não há como ampliar um CHECK sem derrubá-lo. O comentário vai dentro do SQL porque o squawk
  // lê o SQL gerado.
  await sql`
    alter table automation_rules
      -- squawk-ignore ban-drop-constraint
      drop constraint automation_rules_trigger_type_ck,
      add constraint automation_rules_trigger_type_ck check (
        trigger_type in ('registro_criado', 'mudanca_etapa', 'mudanca_campo', 'chegar_data')
      ) not valid
  `.execute(db);
  await sql`
    alter table automation_rules add constraint automation_rules_trigger_date_ck check (
      trigger_type <> 'chegar_data'
      or (trigger_field is not null and trigger_days is not null and trigger_days between -3650 and 3650)
    ) not valid
  `.execute(db);
}

/** Recusa voltar com regra do tipo novo gravada (mesmo excluída): nada é apagado aqui. */
export async function down(db: Kysely<unknown>): Promise<void> {
  const { rows } = await sql<{ n: string }>`
    select count(*) as n from automation_rules where trigger_type = 'chegar_data'
  `.execute(db);
  if (Number(rows[0]?.n ?? 0) > 0) {
    throw new Error("há regra 'chegar a data': mantenha a migração 0176 aplicada");
  }
  await sql`
    alter table automation_rules
      drop constraint automation_rules_trigger_date_ck,
      drop constraint automation_rules_trigger_type_ck,
      add constraint automation_rules_trigger_type_ck check (
        trigger_type in ('registro_criado', 'mudanca_etapa', 'mudanca_campo')
      )
  `.execute(db);
  await sql`
    alter table automation_rules drop column trigger_days, drop column trigger_activated_at
  `.execute(db);
}
