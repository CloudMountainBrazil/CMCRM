import { Kysely, sql } from "kysely";

/**
 * CRM-D (S-CRM-05, S-DLT-01, EXT-CRM-17; dono, 06/12/2026) — contadores de limite COMPARTILHADOS
 * entre processos, no banco, no lugar do `Map` em memória de cada réplica.
 *
 * ## Entrada -> processo -> saida
 * 1. Cada limite é uma linha (`scope`, `key`): `login_fail_account` (hash do e-mail), `login_fail_ip`,
 *    `refresh_ip`, `refresh_token` (hash). E-mail e token entram sempre como SHA-256, nunca em claro.
 * 2. `INSERT ... ON CONFLICT DO UPDATE` incrementa ou reabre a janela numa única instrução: duas
 *    réplicas, ou duas requisições simultâneas, nunca perdem uma contagem.
 * 3. Sem tenant e sem RLS (a chave existe antes de se saber a organização): dado da INSTALAÇÃO,
 *    como `platform_iacache`. Linhas vencidas são apagadas aos poucos pelo próprio serviço.
 *
 * ## Reversao
 * `down()` apaga a tabela; os contadores recomeçam do zero (só afrouxa por uma janela).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table rate_limit_counters (
      scope text not null,
      key text not null,
      window_start timestamptz not null default now(),
      count integer not null default 0 check (count >= 0),
      primary key (scope, key)
    )
  `.execute(db);
  await sql`create index rate_limit_counters_window_idx on rate_limit_counters (window_start)`.execute(
    db,
  );
  await sql`grant select, insert, update, delete on rate_limit_counters to cmcrm_app`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`drop table rate_limit_counters`.execute(db);
}
