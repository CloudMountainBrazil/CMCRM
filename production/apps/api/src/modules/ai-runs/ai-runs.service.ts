import { redactData } from "integrations-security";
import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { seesWholeAccount } from "../permissions/account-visibility.js";

export interface CreateAiRunInput {
  agentKey: string;
  triggerType: string;
  mode: "real" | "dry_run" | "teste_real";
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

/**
 * Fase 7 do doc 14 (migration 0057) — uma linha por sub-ação real executada por um agente de
 * IA aprovado. `aiRunId`/`approvalId` são `null` quando a execução não passou pela fila de
 * aprovação (ex. o botão direto da aba Inteligência, `AccountIntelligencePanel.tsx` →
 * `POST /tasks` com `origin: 'ia'`) — limitação documentada: esse caminho não carrega um
 * `aiRunId` até esta fase (fora de escopo religar isso agora), mas o efeito real ainda precisa
 * da entrada de undo.
 */
export interface RecordAiActionUndoInput {
  aiRunId: string | null;
  approvalId: string | null;
  actionType: string;
  entityTable: string;
  entityId: string;
  undoPayload: Record<string, unknown>;
  performedByUserId: string | null;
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
  private readonly logger = new Logger(AiRunsService.name);

  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  /**
   * Fase 7 do doc 14 — grava a fundação do "desfazer ação de IA" (`ai_action_undo_log`,
   * migration 0057). Best-effort de propósito: o efeito real (tarefa criada, contato gravado,
   * etapa movida) JÁ aconteceu e já foi confirmado ao usuário antes desta chamada — uma falha
   * aqui é uma lacuna na trilha de undo, nunca motivo para desfazer ou reportar erro sobre uma
   * ação que já teve sucesso real.
   */
  async recordUndoLog(tenantContext: TenantContext, input: RecordAiActionUndoInput): Promise<void> {
    try {
      await withTenant(this.db, tenantContext, (trx) =>
        trx
          .insertInto("ai_action_undo_log")
          .values({
            organization_id: tenantContext.organizationId,
            ai_run_id: input.aiRunId,
            approval_id: input.approvalId,
            action_type: input.actionType,
            entity_table: input.entityTable,
            entity_id: input.entityId,
            undo_payload: JSON.stringify(input.undoPayload),
            performed_by_user_id: input.performedByUserId,
          })
          .execute(),
      );
    } catch (err) {
      this.logger.error(
        `falha ao gravar ai_action_undo_log (actionType=${input.actionType}, entityTable=${input.entityTable}, entityId=${input.entityId}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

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
          ...(patch.errorMessage !== undefined
            ? { error_message: redactData(patch.errorMessage) }
            : {}),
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
      // CRM-FINAL1 D8: o NOME do alvo vem na própria lista (sob a RLS do tenant: o que o usuário
      // não enxerga ou já não existe vem `null`). Antes a tela pedia `GET /<tipo>/:id` por alvo e
      // cada alvo apagado virava um 404 no console.
      const targetName = sql<string | null>`case ai_runs.target_type
        when 'opportunity' then (select o.name from opportunities o where o.id::text = ai_runs.target_id::text)
        when 'company' then (select c.name from companies c where c.id::text = ai_runs.target_id::text)
        when 'lead' then (select coalesce(nullif(btrim(l.contact_name), ''), l.channel_handle) from leads l where l.id::text = ai_runs.target_id::text)
        else null end`.as("targetName");
      const createdByName = sql<
        string | null
      >`(select u.name from users u where u.id = ai_runs.created_by_user_id)`.as("createdByName");
      let builder = trx.selectFrom("ai_runs").select([...RUN_COLUMNS, targetName, createdByName]);
      if (filter.agentKey) builder = builder.where("ai_runs.agent_key", "=", filter.agentKey);
      if (filter.targetType) builder = builder.where("ai_runs.target_type", "=", filter.targetType);
      if (filter.targetId) builder = builder.where("ai_runs.target_id", "=", filter.targetId);
      return builder.orderBy("ai_runs.created_at", "desc").limit(200).execute();
    });
  }

  /**
   * Trace entregue a uma pessoa: execução da análise de conta guarda o texto gerado com TODOS os
   * negócios, então sai sem conteúdo para quem não vê a conta inteira.
   */
  async withoutHiddenAccountAi<
    T extends { agentKey: string; targetType: string | null; targetId: string | null },
  >(tenantContext: TenantContext, viewerEmail: string, runs: T[]): Promise<T[]> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const whole = new Map<string, boolean>();
      const out: T[] = [];
      for (const run of runs) {
        if (run.agentKey !== "inteligencia-conta" || run.targetType !== "company") {
          out.push(run);
          continue;
        }
        const id = run.targetId;
        if (id !== null && !whole.has(id)) {
          whole.set(id, await seesWholeAccount(trx, viewerEmail, id));
        }
        out.push(
          id !== null && whole.get(id)
            ? run
            : { ...run, inputSnapshot: null, output: null, evidence: null, errorMessage: null },
        );
      }
      return out;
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
