import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "db";
import { resolveOpportunityScopeCondition, resolveOpportunityViewer } from "./opportunity-scope.js";

/**
 * A análise de IA de uma conta é gerada UMA vez, com todos os negócios dela. Só a recebe (e só
 * pede uma nova) quem enxerga TODAS as oportunidades da conta (conceito 13.5).
 */
export const ACCOUNT_AI_UNAVAILABLE =
  "A análise de IA desta conta não está disponível para o seu perfil de acesso. Os números desta tela consideram o que você pode consultar.";

/** Condição "o viewer enxerga todas as oportunidades desta empresa"; `null` = perfil sem recorte. */
export async function resolveWholeAccountCondition(
  trx: Transaction<Database>,
  viewerEmail: string,
  companyId: RawBuilder<unknown>,
): Promise<RawBuilder<boolean> | null> {
  const viewer = await resolveOpportunityViewer(trx, viewerEmail);
  const scope = await resolveOpportunityScopeCondition(trx, viewer);
  if (!scope) return null;
  // `is not true`: negócio sem responsável (comparação nula) também conta como fora do alcance.
  return sql<boolean>`not exists (select 1 from opportunities where opportunities.company_id = ${companyId} and opportunities.deleted_at is null and (${scope}) is not true)`;
}

export async function seesWholeAccount(
  trx: Transaction<Database>,
  viewerEmail: string,
  companyId: string,
): Promise<boolean> {
  const condition = await resolveWholeAccountCondition(trx, viewerEmail, sql`${companyId}::uuid`);
  if (!condition) return true;
  const { rows } = await sql<{ ok: boolean }>`select ${condition} as ok`.execute(trx);
  return rows[0]?.ok === true;
}
