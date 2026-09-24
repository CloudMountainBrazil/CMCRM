import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/** Fase 21 (doc 12 §3, Tema 8, Parte C) — job recém-concluído continua visível por 15s no rodapé (transição percebível de 100%), depois some sozinho (leitura filtra por tempo, a escrita em `job_runs` nunca apaga linha). */
const RECENTLY_FINISHED_WINDOW_MS = 15_000;

/**
 * **Expiração de execução abandonada** — Fase 1 do doc 19, entregável 6.
 *
 * `job_runs` só sai de `em_execucao` quando a atividade do worker escreve o desfecho. Se o
 * worker morre no meio (reinício da stack, container derrubado), a linha fica em
 * `em_execucao` **para sempre** — e o rodapé, que filtrava só por status, mostrava a barra
 * dessas execuções mortas indefinidamente, paradas em 0%.
 *
 * Medido no banco de `cmcrm-dev-01` em 19/08/2026: **3 linhas `imap_poll` presas desde 13, 14
 * e 16/08** (`completed_steps = 0`), somadas ao poll real em curso — as quatro barras
 * repetidas de "Sincronização de e-mail (IMAP)" que a captura da Fase 0 registrou.
 *
 * A janela sai da MEDIÇÃO, não de chute: a execução mais longa já registrada em toda a base
 * (3.700 linhas) é um `imap_poll` de **370s**, com média de 6s; o pior caso de qualquer outro
 * tipo é 27s. 30 minutos dão quase 5× de folga sobre o pior caso real e ainda assim expiram
 * órfãos de dias.
 *
 * ⚠ Isto é filtro de LEITURA, igual ao de cima: nenhuma linha é apagada nem reescrita, e a
 * auditoria de `job_runs` continua inteira. Um job legítimo que ultrapasse 30 minutos some do
 * rodapé mas segue rodando e grava o desfecho normalmente — o rodapé é feedback de execução
 * em curso, não a fonte de verdade da execução.
 *
 * `ai_runs` morre da MESMA forma (worker do Temporal derrubado no meio, doc 06-LICOES.md,
 * achado de 24/09/2026: uma linha do agente `inteligencia-conta` presa em `em_execucao` desde
 * 18:33:31Z) — mesmo raciocínio, mesma medição, então `listMyActiveAiJobs` reaproveita esta
 * constante em vez de inventar uma segunda janela para o mesmo defeito. Exportada para
 * `AccountIntelligenceService` (a tela) também herdar a MESMA janela, fonte única.
 */
export const ABANDONED_JOB_WINDOW_MS = 30 * 60_000;

export interface ActiveBatchJob {
  id: string;
  kind: string;
  status: string;
  totalSteps: number;
  completedSteps: number;
  percent: number;
  detail: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface ActiveAiJob {
  id: string;
  agentKey: string;
  startedAt: Date;
}

/**
 * Leitura de `job_runs` (migration 0032) — dado da INSTALAÇÃO inteira, sem `organization_id`
 * (mesmo raciocínio de `PlatformOperationsService`/`platform_installation_status`): `db` cru,
 * nunca `withTenant`. `ai_runs` (execução de IA de chamada única) já é tenant-scoped e,
 * diferente de `AiRunsService.list` (`AiGovernanceGuard`, só Gestor Comercial/Administrador),
 * aqui o recorte é por DONO (`created_by_user_id = viewer`) — qualquer usuário autenticado
 * pode ver que a PRÓPRIA chamada de IA está rodando no rodapé, sem precisar de governança
 * para ver o trace completo de todo mundo.
 */
@Injectable()
export class JobsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async listActiveBatchJobs(): Promise<ActiveBatchJob[]> {
    const cutoff = new Date(Date.now() - RECENTLY_FINISHED_WINDOW_MS);
    const abandonedCutoff = new Date(Date.now() - ABANDONED_JOB_WINDOW_MS);
    const rows = await this.db
      .selectFrom("job_runs")
      .select([
        "id",
        "kind",
        "status",
        "total_steps as totalSteps",
        "completed_steps as completedSteps",
        "detail",
        "started_at as startedAt",
        "finished_at as finishedAt",
      ])
      .where((eb) =>
        eb.or([
          eb.and([eb("status", "=", "em_execucao"), eb("started_at", ">", abandonedCutoff)]),
          eb("finished_at", ">", cutoff),
        ]),
      )
      .orderBy("started_at", "desc")
      .limit(20)
      .execute();
    return rows.map((row) => ({
      ...row,
      percent: row.totalSteps > 0 ? Math.round((row.completedSteps / row.totalSteps) * 100) : 0,
    }));
  }

  async listMyActiveAiJobs(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<ActiveAiJob[]> {
    const abandonedCutoff = new Date(Date.now() - ABANDONED_JOB_WINDOW_MS);
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await trx
        .selectFrom("users")
        .select("id")
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      if (!viewer) return [];
      const rows = await trx
        .selectFrom("ai_runs")
        .select(["id", "agent_key as agentKey", "started_at as startedAt"])
        .where("status", "=", "em_execucao")
        .where("started_at", ">", abandonedCutoff)
        .where("created_by_user_id", "=", viewer.id)
        .orderBy("started_at", "desc")
        .limit(5)
        .execute();
      return rows;
    });
  }
}
