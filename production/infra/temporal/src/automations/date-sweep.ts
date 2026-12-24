import type { Kysely } from "kysely";
import {
  enfileirarPorData,
  withTenant,
  type AutomationCondition,
  type Database,
  type EntidadeDaTarefa,
} from "db";
import { listarOrganizacoes } from "./sweep.js";

export interface AutomationDateSweepResult {
  rulesScanned: number;
  enqueued: number;
  failed: number;
}

/**
 * "Quando chegar a data": passa por cada regra ligada, no fuso da própria organização, e enfileira o
 * que venceu. Quem executa a ação é `runAutomationSweep`, como nos demais gatilhos. Uma regra que
 * falhar não impede as outras; a próxima hora tenta de novo, dentro dos dias que se recuperam.
 */
export async function runAutomationDateSweep(
  db: Kysely<Database>,
  agora: Date = new Date(),
): Promise<AutomationDateSweepResult> {
  const organizations = await listarOrganizacoes(db);
  const total: AutomationDateSweepResult = { rulesScanned: 0, enqueued: 0, failed: 0 };
  const falhou = (alvo: string, err: unknown) => {
    total.failed += 1;
    const motivo = err instanceof Error ? err.message : "falha";
    console.error(`[automation-date-sweep] ${alvo}: ${motivo}`);
  };

  for (const { id: orgId } of organizations) {
    const tenant = { organizationId: orgId };
    let fuso;
    let regras;
    try {
      [fuso, regras] = await withTenant(db, tenant, async (trx) => {
        const org = await trx
          .selectFrom("organizations")
          .select("timezone")
          .where("id", "=", orgId)
          .executeTakeFirst();
        const ligadas = await trx
          .selectFrom("automation_rules")
          .select([
            "id",
            "entity_type",
            "trigger_field",
            "trigger_days",
            "trigger_activated_at",
            "condition",
          ])
          .where("organization_id", "=", orgId)
          .where("trigger_type", "=", "chegar_data")
          .where("enabled", "=", true)
          .where("deleted_at", "is", null)
          .orderBy("created_at", "asc")
          .execute();
        // organização que sumiu depois da listagem não tem regra a varrer
        return [org?.timezone ?? "UTC", org ? ligadas : []] as const;
      });
    } catch (err) {
      falhou(`organização ${orgId}`, err);
      continue;
    }

    for (const regra of regras) {
      total.rulesScanned += 1;
      try {
        total.enqueued += await withTenant(db, tenant, (trx) =>
          enfileirarPorData(
            trx,
            orgId,
            {
              id: regra.id,
              entityType: regra.entity_type as EntidadeDaTarefa,
              field: regra.trigger_field!,
              offsetDays: Number(regra.trigger_days),
              condition: (regra.condition as AutomationCondition | null) ?? null,
              activatedAt: regra.trigger_activated_at ?? agora,
            },
            fuso,
            agora,
          ),
        );
      } catch (err) {
        falhou(`regra ${regra.id}`, err);
      }
    }
  }
  return total;
}
