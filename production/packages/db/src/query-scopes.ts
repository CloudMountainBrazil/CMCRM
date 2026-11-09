import { sql, type SelectQueryBuilder } from "kysely";

/**
 * D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026, migration 0105): oportunidade excluída
 * (lógica, `deleted_at`) some de toda leitura — ponto CENTRAL para o `.where` que qualquer
 * leitor novo de `opportunities` (direto ou via join, em `apps/api` ou `infra/temporal`,
 * os dois consomem este pacote) precisa aplicar via `.$call(whereOpportunityNotDeleted)`
 * (idioma nativo do Kysely para compor condição em qualquer `SelectQueryBuilder`), em vez de
 * repetir a condição em cada call site. Predicado em `sql` puro (mesmo padrão já usado em
 * `proposals.service.ts`/`activities.ts` para condição cross-table) — sidesteps a
 * verificação de coluna tipada do Kysely, que exigiria `TB` conter literalmente
 * `"opportunities"`, nem sempre o caso em toda chamada (ex. `selectFrom("opportunities")`
 * sem alias nenhum): funciona igual com ou sem join.
 *
 * Não cobre consulta via `sql` puro de ponta a ponta (tagged template inteiro, sem
 * `QueryBuilder` nenhum para compor) — aí filtrar `deleted_at is null` direto no texto, no
 * mesmo espírito. Exceções deliberadas que NUNCA chamam isto: exportação LGPD
 * (`privacy/tenant-export.ts`, dump genérico por tabela, a excluída precisa continuar nele,
 * marcada pelo próprio `deleted_at`) e auditoria (`audit_opportunities`, trigger, não lê por
 * aqui).
 */
export function whereOpportunityNotDeleted<DB, TB extends keyof DB, O>(
  qb: SelectQueryBuilder<DB, TB, O>,
): SelectQueryBuilder<DB, TB, O> {
  return qb.where(sql<boolean>`opportunities.deleted_at is null`);
}
