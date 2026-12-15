import { Kysely, sql } from "kysely";

/**
 * CRM-Q3 (b) — decisão do dono, 15/12/2026: o enriquecimento AUTOMÁTICO de empresa por IA
 * (análise de inteligência de conta, disparada ao criar a empresa ou torná-la estratégica) passa a
 * ter LIMITE POR USUÁRIO, "configurável no painel de controle". Até aqui só havia a pausa de 10
 * minutos por empresa: um usuário que importava ou criava dezenas de empresas gastava o orçamento
 * mensal de IA da organização inteira sem teto.
 *
 * ## Entrada -> processo -> saída
 * 1. O Administrador define, em Administração > Consumo de IA, quantas análises automáticas cada
 *    usuário pode disparar por dia (janela móvel de 24 horas). Fica em
 *    `organizations.ai_auto_analysis_per_user_daily`; a mudança é auditada pelo gatilho
 *    `audit_organizations` (0138), como o orçamento mensal.
 * 2. O gatilho automático conta as execuções `trigger_type = 'automatico'` do usuário nas últimas
 *    24 horas; no teto, a análise automática não roda (a empresa é criada normalmente) e o botão
 *    manual continua valendo.
 *
 * ## Padrão: 20 por usuário por dia
 * Cobre a criação manual de empresas de um dia de trabalho de um vendedor, e barra importação em
 * lote (centenas) e laço de script. `0` desliga a análise automática; teto máximo 1000.
 *
 * ## Reversão
 * `down()` remove a coluna.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table organizations
      add column ai_auto_analysis_per_user_daily integer not null default 20
        constraint organizations_ai_auto_analysis_per_user_daily_chk
        check (ai_auto_analysis_per_user_daily between 0 and 1000)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`alter table organizations drop column ai_auto_analysis_per_user_daily`.execute(db);
}
