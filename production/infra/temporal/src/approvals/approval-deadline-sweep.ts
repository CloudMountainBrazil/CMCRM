import type { Kysely } from "kysely";
import { withTenant, type Database } from "db";

/**
 * S-CRM-04 (dono, 06/12/2026) — varredura do prazo de aprovação de desconto.
 *
 * `approvals.deadline_at` era gravado (faixa, `deadline_hours`) e nunca lido para agir. Regra
 * decidida: a aprovação que passa do prazo da faixa **escala ao administrador** — aviso no sino
 * e `escalated_at` — e **não expira sozinha**: continua pendente até alguém decidir.
 *
 * Idempotência: só entram aprovações com `escalated_at is null`; o UPDATE repete a condição, de
 * modo que duas varreduras concorrentes não avisam duas vezes. Limite por organização por ciclo
 * (`BATCH_PER_ORG`) para a primeira rodada sobre aprovações antigas não virar rajada de avisos.
 *
 * Sem leitura cross-tenant aqui: quem chama (a activity, já na allowlist de `withScheduler`)
 * lista só `organizations.id` e passa os ids; tudo o mais roda em `withTenant`, com a RLS da
 * própria organização.
 */
export interface ApprovalDeadlineSweepResult {
  escalated: number;
  notifications: number;
  errors: string[];
}

const BATCH_PER_ORG = 50;

export async function runApprovalDeadlineSweep(
  db: Kysely<Database>,
  organizationIds: string[],
  now = new Date(),
): Promise<ApprovalDeadlineSweepResult> {
  const result: ApprovalDeadlineSweepResult = { escalated: 0, notifications: 0, errors: [] };

  for (const organizationId of organizationIds) {
    const organization = { id: organizationId };
    try {
      await withTenant(db, { organizationId: organization.id }, async (trx) => {
        const overdue = await trx
          .selectFrom("approvals")
          .select(["id", "subject"])
          .where("category", "=", "comerciais")
          .where("status", "in", ["pendente", "parcial"])
          .where("deadline_at", "is not", null)
          .where("deadline_at", "<=", now)
          .where("escalated_at", "is", null)
          .orderBy("deadline_at", "asc")
          .limit(BATCH_PER_ORG)
          .execute();
        if (overdue.length === 0) return;

        const admins = await trx
          .selectFrom("users")
          .select("id")
          .where("role", "=", "org_admin")
          .where("status", "not in", ["inativo", "removido"])
          .execute();

        for (const approval of overdue) {
          const marked = await trx
            .updateTable("approvals")
            .set({ escalated_at: now.toISOString() })
            .where("id", "=", approval.id)
            .where("escalated_at", "is", null)
            .returning(["id"])
            .executeTakeFirst();
          if (!marked) continue;
          result.escalated += 1;
          if (admins.length === 0) continue;
          await trx
            .insertInto("notifications")
            .values(
              admins.map((admin) => ({
                organization_id: organization.id,
                user_id: admin.id,
                kind: "aprovacao_escalada",
                title: `Aprovação vencida, escalada ao administrador: ${approval.subject}`,
                route: "/app/approvals",
                source_table: "approvals_escalation",
                source_id: approval.id,
              })),
            )
            .execute();
          result.notifications += admins.length;
        }
      });
    } catch (error) {
      result.errors.push(
        `${organization.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return result;
}
