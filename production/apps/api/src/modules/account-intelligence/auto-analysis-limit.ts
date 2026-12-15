import type { Transaction } from "kysely";
import { sql } from "kysely";
import type { Database } from "db";

/**
 * CRM-Q3 (b), decisão do dono (15/12/2026): o enriquecimento automático de empresa por IA tem
 * limite POR USUÁRIO, configurável pelo Administrador (Administração > Consumo de IA).
 *
 * Padrão 20 por usuário em 24 horas (janela móvel): cobre o cadastro manual de empresas de um dia
 * de trabalho de um vendedor e barra a importação em lote e o laço de script, que antes gastavam o
 * orçamento mensal de IA da organização inteira. Deve coincidir com o `default` da migration 0160.
 * `0` desliga o gatilho automático; o botão manual continua valendo (tem a própria pausa de 10 min
 * por empresa).
 */
export const AUTO_ANALYSIS_PER_USER_DAILY_DEFAULT = 20;

export const AUTO_ANALYSIS_WINDOW_HOURS = 24;

/**
 * Quantas análises automáticas o usuário já disparou na janela, contando toda execução registrada
 * (inclusive as que falharam: o custo de tentativa é do usuário, e contar só as concluídas deixaria
 * um laço de falhas ilimitado).
 */
export async function autoAnalysesInWindow(
  trx: Transaction<Database>,
  userId: string,
  agentKey: string,
): Promise<number> {
  const row = await trx
    .selectFrom("ai_runs")
    .select(sql<string>`count(*)`.as("n"))
    .where("agent_key", "=", agentKey)
    .where("trigger_type", "=", "automatico")
    .where("created_by_user_id", "=", userId)
    .where(sql<boolean>`created_at > now() - make_interval(hours => ${AUTO_ANALYSIS_WINDOW_HOURS})`)
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}
