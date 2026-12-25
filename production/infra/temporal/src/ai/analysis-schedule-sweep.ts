import type { Kysely, Transaction } from "kysely";
import { currentBudgetUsage, withScheduler, withTenant, type Database } from "db";

/**
 * Varredura dos agendamentos de Análise de IA (doc 14 §2 Fase 6, escopo 3 — "agendar, com
 * guarda de orçamento").
 *
 * ⚠ **A guarda de orçamento é verificada AQUI, antes de criar a execução** — e não só lá na
 * frente, dentro de `runAiAgentActivity`. As duas checagens existem de propósito: a de lá
 * protege toda chamada de modelo do sistema; a daqui evita criar uma linha em `ai_runs` que
 * já nasce condenada e, principalmente, **deixa registrado no agendamento** que ele foi pulado
 * por teto estourado (`last_run_status = 'pulado_orcamento'`). Sem isso, um agendamento que
 * parou de rodar sumiria em silêncio — que é como custo recorrente vira surpresa.
 *
 * O reagendamento acontece nos DOIS casos (disparado ou pulado): um agendamento pulado hoje
 * tenta de novo no próximo ciclo, quando o mês pode ter virado.
 */
export interface AnalysisScheduleSweepResult {
  due: number;
  triggered: Array<{ scheduleId: string; runId: string; organizationId: string; prompt: string; requestedByUserEmail: string }>;
  skippedBudget: number;
  skippedPermission: number;
  errors: string[];
}

export type ScheduleCadence = "diaria" | "semanal" | "mensal";

export function nextRunAt(cadence: ScheduleCadence, from: Date): Date {
  const base = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), 9));
  if (base <= from) base.setUTCDate(base.getUTCDate() + 1);
  if (cadence === "diaria") return base;
  if (cadence === "semanal") {
    base.setUTCDate(base.getUTCDate() + 6);
    return base;
  }
  base.setUTCMonth(base.getUTCMonth() + 1);
  return base;
}

/**
 * ⚠ **Nenhuma leitura cross-tenant de `ai_analysis_schedules`.** A forma óbvia — pegar todos os
 * agendamentos vencidos de todas as organizações numa consulta — exigiria uma policy
 * `*_select_scheduler` PERMISSIVA na tabela nova, e é exatamente o que CMCRM-P3-005 registra
 * como risco: policy cross-tenant sem recorte de coluna, numa tabela que guarda o `prompt`
 * escrito pelo cliente. O `withScheduler()` aqui lê **uma coluna** (`organizations.id`, policy
 * que já existe desde a migration 0005); tudo o mais acontece dentro de `withTenant()`, com a
 * RLS da própria organização ativa. O custo é uma consulta indexada por organização por ciclo —
 * o mesmo padrão da varredura de retenção e do snapshot de saúde.
 */
export async function runAnalysisScheduleSweep(
  db: Kysely<Database>,
  now = new Date(),
): Promise<AnalysisScheduleSweepResult> {
  const result: AnalysisScheduleSweepResult = { due: 0, triggered: [], skippedBudget: 0, skippedPermission: 0, errors: [] };

  const organizations = await withScheduler(db, async (trx) =>
    trx.selectFrom("organizations").select(["id"]).execute(),
  );

  for (const organization of organizations) {
    try {
      await withTenant(db, { organizationId: organization.id }, async (trx) => {
        const due = await trx
          .selectFrom("ai_analysis_schedules")
          .select(["id", "name", "prompt", "cadence", "created_by_user_id as createdByUserId"])
          .where("enabled", "=", true)
          .where("next_run_at", "<=", now)
          .limit(20)
          .execute();
        if (due.length === 0) return;
        result.due += due.length;

        const settings = await trx
          .selectFrom("organizations")
          .select([
            "ai_enabled as aiEnabled",
            "ai_monthly_budget_usd as budget",
          ])
          .executeTakeFirst();

        const budget = Number(settings?.budget ?? 0);
        // Consumo do CICLO de cobrança (fallback: mês civil); a virada de período refaz o acumulador.
        const { usageUsd: usage } = await currentBudgetUsage(trx, organization.id, now);
        const blocked = !settings?.aiEnabled || (budget > 0 && usage >= budget);

        for (const schedule of due) {
          if (!(await podePedirAnalise(trx, schedule.createdByUserId))) {
            result.skippedPermission += 1;
            await desligarSemPermissao(trx, organization.id, schedule, now);
            continue;
          }

          if (blocked) {
            result.skippedBudget += 1;
            await trx
              .updateTable("ai_analysis_schedules")
              .set({
                last_run_at: now.toISOString(),
                last_run_status: settings?.aiEnabled ? "pulado_orcamento" : "pulado_ia_desligada",
                next_run_at: nextRunAt(schedule.cadence as ScheduleCadence, now).toISOString(),
              })
              .where("id", "=", schedule.id)
              .execute();
            continue;
          }

          const requester = schedule.createdByUserId
            ? await trx
                .selectFrom("users")
                .select(["email"])
                .where("id", "=", schedule.createdByUserId)
                .executeTakeFirst()
            : null;

          const run = await trx
            .insertInto("ai_runs")
            .values({
              organization_id: organization.id,
              agent_key: "analise-ia",
              trigger_type: "agendado",
              mode: "real",
              target_type: null,
              target_id: null,
              status: "em_execucao",
              input_snapshot: JSON.stringify({ scheduleId: schedule.id, prompt: schedule.prompt }),
              created_by_user_id: schedule.createdByUserId,
            })
            .returning("id")
            .executeTakeFirstOrThrow();

          await trx
            .updateTable("ai_analysis_schedules")
            .set({
              last_run_at: now.toISOString(),
              last_run_status: "disparado",
              last_ai_run_id: run.id,
              next_run_at: nextRunAt(schedule.cadence as ScheduleCadence, now).toISOString(),
            })
            .where("id", "=", schedule.id)
            .execute();

          result.triggered.push({
            scheduleId: schedule.id,
            runId: run.id,
            organizationId: organization.id,
            prompt: schedule.prompt,
            requestedByUserEmail: requester?.email ?? "agendamento@cmcrm.local",
          });
        }
      });
    } catch (err) {
      result.errors.push(
        `organização ${organization.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return result;
}

/** Perfis com recorte de oportunidades: espelho de `resolveOpportunityScopeCondition` (API). */
const PERFIS_COM_RECORTE = ["executivo-comercial", "visualizador", "gestor-comercial", "pre-vendas"];

/**
 * A mesma trava do pedido direto (`AiAgentsService.assertCanRequest`), conferida NA HORA DE RODAR:
 * relatórios e visão da organização inteira. Sem dono, desligado ou sem perfil: não roda.
 */
async function podePedirAnalise(trx: Transaction<Database>, userId: string | null) {
  if (!userId) return false;
  const user = await trx
    .selectFrom("users")
    .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
    .select([
      "users.role",
      "users.status",
      "permission_profiles.slug as slug",
      "permission_profiles.data_scope as dataScope",
      "permission_profiles.capabilities as capabilities",
    ])
    .where("users.id", "=", userId)
    .executeTakeFirst();
  if (!user || user.status !== "ativo") return false;
  if (user.role === "org_admin") return true;
  const capabilities = Array.isArray(user.capabilities) ? (user.capabilities as string[]) : [];
  return (
    capabilities.includes("reports.view") &&
    user.dataScope === "legacy" &&
    !PERFIS_COM_RECORTE.includes(user.slug ?? "")
  );
}

/** Desliga (para avisar uma vez só) e avisa o dono do agendamento. */
async function desligarSemPermissao(
  trx: Transaction<Database>,
  organizationId: string,
  schedule: { id: string; name: string; createdByUserId: string | null },
  now: Date,
) {
  await trx
    .updateTable("ai_analysis_schedules")
    .set({ enabled: false, last_run_at: now.toISOString(), last_run_status: "pulado_sem_permissao" })
    .where("id", "=", schedule.id)
    .execute();
  if (!schedule.createdByUserId) return;
  await trx
    .insertInto("notifications")
    .values({
      organization_id: organizationId,
      user_id: schedule.createdByUserId,
      kind: "analise_agendada_sem_permissao",
      title: `Análise agendada desligada: ${schedule.name}`,
      body: "Seu perfil não dá acesso aos números da organização, que esta análise lê. Ela não vai mais rodar.",
      route: "/app/ai-analysis",
      source_table: "ai_analysis_schedules",
      source_id: schedule.id,
    })
    .execute();
}
