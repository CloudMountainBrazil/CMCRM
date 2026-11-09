import type { Kysely } from "kysely";

/**
 * U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): "PROIBIR o
 * solicitante de decidir o próprio desconto; exceção CONFIGURÁVEL nas regras comerciais
 * (approval-settings); toda decisão exige justificativa". Até aqui `ApprovalsController`/
 * `ApprovalsService.decideItem` não comparava quem decide com `approvals.requested_by_user_id`
 * (gravado e lido desde a Fase 9) — quem pedia a aprovação de desconto podia aprová-la sozinho,
 * sem confirmação nem motivo.
 *
 * Duas colunas, mesmo padrão de `discount_escalation_enabled` (migration 0063 — interruptor
 * separado em `organizations`, não embutido em `approval_tiers`):
 *
 * - `organizations.discount_self_decision_allowed`: exceção explícita e configurável por
 *   organização (`PATCH /organizations/me/approval-settings`, só `org_admin`). Default
 *   `false` — a regra nasce PROIBINDO; nenhuma organização existente ganha a exceção de
 *   graça com esta migration.
 * - `approval_items.decision_justification`: a justificativa que toda decisão (aprovar ou
 *   rejeitar) passa a exigir, independente de ser autoaprovação ou não. Nullable porque todo
 *   item pendente ainda não tem decisão nem justificativa.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("organizations")
    .addColumn("discount_self_decision_allowed", "boolean", (c) => c.notNull().defaultTo(false))
    .execute();

  await db.schema
    .alterTable("approval_items")
    .addColumn("decision_justification", "text")
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("approval_items").dropColumn("decision_justification").execute();
  await db.schema
    .alterTable("organizations")
    .dropColumn("discount_self_decision_allowed")
    .execute();
}
