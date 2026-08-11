import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

/** Fase 21 (doc 12 §3, Tema 8, Parte C) — job recém-concluído continua visível por 15s no rodapé (transição percebível de 100%), depois some sozinho (leitura filtra por tempo, a escrita em `job_runs` nunca apaga linha). */
const RECENTLY_FINISHED_WINDOW_MS = 15_000;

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
      .where((eb) => eb.or([eb("status", "=", "em_execucao"), eb("finished_at", ">", cutoff)]))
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
        .where("created_by_user_id", "=", viewer.id)
        .orderBy("started_at", "desc")
        .limit(5)
        .execute();
      return rows;
    });
  }
}
