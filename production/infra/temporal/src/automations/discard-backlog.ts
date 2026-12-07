import { withScheduler, withTenant, type Database } from "db";
import type { Kysely } from "kysely";

/** Texto gravado em `automation_runs.error` dos runs descartados (consultável, não some). */
export const BACKLOG_DISCARD_REASON =
  "expirado: acúmulo anterior à ativação do agendador de automações (A-C-03); descartado sem executar";

export interface DiscardBacklogResult {
  organizationsScanned: number;
  /** Quantos runs 'pendente' criados antes de `before` existem (contagem por metadado). */
  pending: number;
  /** Quantos foram marcados (0 no ensaio). */
  discarded: number;
}

/**
 * A-C-03 (decisão do dono, 06/12/2026): ao LIGAR o schedule `cmcrm-automation-sweep` pela primeira
 * vez, o outbox pode ter semanas de `automation_runs` pendentes (o schedule nunca existiu). Se o
 * sweep rodasse sobre ele, dispararia de uma vez webhooks, e-mails, notificações e tarefas
 * retroativas. Este passo, ANTES do `ensure-automation-sweep-schedule`, marca esse acúmulo como
 * expirado (`status = 'falhou'` + `BACKLOG_DISCARD_REASON`, `finished_at` preenchido), sem executar
 * nenhuma ação. O CHECK da tabela não tem um status "expirado"; `falhou` com o motivo escrito é o
 * que existe sem migration, e o sweep não reprocessa `falhou`.
 *
 * Sem `apply`, só conta (ensaio). `before` limita aos runs criados antes do instante (padrão:
 * agora). Só toca `pendente`; nunca `executando`, `concluido` nem `falhou`. Respeita RLS: um
 * tenant por vez, mesmo caminho do sweep.
 */
export async function discardAutomationBacklog(
  db: Kysely<Database>,
  opts: { apply: boolean; before?: Date },
): Promise<DiscardBacklogResult> {
  const before = (opts.before ?? new Date()).toISOString();
  const organizations = await withScheduler(db, (trx) =>
    trx.selectFrom("organizations").select(["id"]).execute(),
  );
  let pending = 0;
  let discarded = 0;
  for (const org of organizations) {
    await withTenant(db, { organizationId: org.id }, async (trx) => {
      const q = trx
        .selectFrom("automation_runs")
        .where("status", "=", "pendente")
        .where("created_at", "<", before);
      const counted = await q
        .select((eb) => eb.fn.countAll<string>().as("n"))
        .executeTakeFirstOrThrow();
      pending += Number(counted.n);
      if (!opts.apply || Number(counted.n) === 0) return;
      const res = await trx
        .updateTable("automation_runs")
        .set({
          status: "falhou",
          error: BACKLOG_DISCARD_REASON,
          finished_at: new Date().toISOString(),
        })
        .where("status", "=", "pendente")
        .where("created_at", "<", before)
        .executeTakeFirst();
      discarded += Number(res.numUpdatedRows);
    });
  }
  return { organizationsScanned: organizations.length, pending, discarded };
}
