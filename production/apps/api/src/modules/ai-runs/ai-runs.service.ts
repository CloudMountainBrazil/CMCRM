import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";

export interface CreateAiRunInput {
  agentKey: string;
  triggerType: string;
  mode: "real" | "dry_run";
  targetType?: string | null;
  targetId?: string | null;
  inputSnapshot?: unknown;
  createdByUserId?: string | null;
}

export interface CompleteAiRunInput {
  status: string;
  output?: unknown;
  evidence?: string | null;
  confidence?: number | null;
  tokensInput?: number | null;
  tokensOutput?: number | null;
  costUsd?: number | null;
  relatedApprovalId?: string | null;
  errorMessage?: string | null;
}

const RUN_COLUMNS = [
  "ai_runs.id",
  "ai_runs.agent_key as agentKey",
  "ai_runs.trigger_type as triggerType",
  "ai_runs.mode",
  "ai_runs.target_type as targetType",
  "ai_runs.target_id as targetId",
  "ai_runs.status",
  "ai_runs.input_snapshot as inputSnapshot",
  "ai_runs.output",
  "ai_runs.evidence",
  "ai_runs.confidence",
  "ai_runs.tokens_input as tokensInput",
  "ai_runs.tokens_output as tokensOutput",
  "ai_runs.cost_usd as costUsd",
  "ai_runs.provider",
  "ai_runs.model",
  "ai_runs.related_approval_id as relatedApprovalId",
  "ai_runs.error_message as errorMessage",
  "ai_runs.created_by_user_id as createdByUserId",
  "ai_runs.started_at as startedAt",
  "ai_runs.finished_at as finishedAt",
  "ai_runs.created_at as createdAt",
] as const;

/**
 * Dona de `ai_runs` (doc 10 §3 Fase 10, módulo `ai-runs`) — trace real de cada execução de
 * agente (doc 01 §10.6). Só é ESCRITA pelo runtime de agentes (`ai-agents`, via Activity do
 * Temporal e via o listener síncrono de decisão de aprovação) — nenhuma rota HTTP de escrita
 * exposta aqui, evita um segundo caminho de gravar trace fora do runtime real. Leitura é
 * governança de IA (`AiGovernanceGuard`, `/app/admin/ai/runs`).
 */
@Injectable()
export class AiRunsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async create(tenantContext: TenantContext, input: CreateAiRunInput) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const inserted = await trx
        .insertInto("ai_runs")
        .values({
          organization_id: tenantContext.organizationId,
          agent_key: input.agentKey,
          trigger_type: input.triggerType,
          mode: input.mode,
          target_type: input.targetType ?? null,
          target_id: input.targetId ?? null,
          status: "em_execucao",
          input_snapshot:
            input.inputSnapshot !== undefined ? JSON.stringify(input.inputSnapshot) : null,
          created_by_user_id: input.createdByUserId ?? null,
        })
        .returning(RUN_COLUMNS)
        .executeTakeFirstOrThrow();
      return inserted;
    });
  }

  async complete(tenantContext: TenantContext, id: string, patch: CompleteAiRunInput) {
    return withTenant(this.db, tenantContext, async (trx) => {
      await trx
        .updateTable("ai_runs")
        .set({
          status: patch.status,
          ...(patch.output !== undefined ? { output: JSON.stringify(patch.output) } : {}),
          ...(patch.evidence !== undefined ? { evidence: patch.evidence } : {}),
          ...(patch.confidence !== undefined
            ? { confidence: patch.confidence === null ? null : String(patch.confidence) }
            : {}),
          ...(patch.tokensInput !== undefined ? { tokens_input: patch.tokensInput } : {}),
          ...(patch.tokensOutput !== undefined ? { tokens_output: patch.tokensOutput } : {}),
          ...(patch.costUsd !== undefined
            ? { cost_usd: patch.costUsd === null ? null : String(patch.costUsd) }
            : {}),
          ...(patch.relatedApprovalId !== undefined
            ? { related_approval_id: patch.relatedApprovalId }
            : {}),
          ...(patch.errorMessage !== undefined ? { error_message: patch.errorMessage } : {}),
          finished_at: new Date().toISOString(),
        })
        .where("id", "=", id)
        .execute();
      return trx
        .selectFrom("ai_runs")
        .select(RUN_COLUMNS)
        .where("ai_runs.id", "=", id)
        .executeTakeFirstOrThrow();
    });
  }

  async list(
    tenantContext: TenantContext,
    filter: { agentKey?: string; targetType?: string; targetId?: string } = {},
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx.selectFrom("ai_runs").select(RUN_COLUMNS);
      if (filter.agentKey) builder = builder.where("ai_runs.agent_key", "=", filter.agentKey);
      if (filter.targetType) builder = builder.where("ai_runs.target_type", "=", filter.targetType);
      if (filter.targetId) builder = builder.where("ai_runs.target_id", "=", filter.targetId);
      return builder.orderBy("ai_runs.created_at", "desc").limit(200).execute();
    });
  }

  async findById(tenantContext: TenantContext, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const run = await trx
        .selectFrom("ai_runs")
        .select(RUN_COLUMNS)
        .where("ai_runs.id", "=", id)
        .executeTakeFirst();
      if (!run) throw new NotFoundException("execução de agente não encontrada");
      return run;
    });
  }
}
