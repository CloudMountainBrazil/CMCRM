import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { TenantContext } from "db";
import { LeadsService } from "../leads/leads.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";

interface AiApprovalDecidedEvent {
  tenantContext: TenantContext;
  viewerEmail: string;
  approvalId: string;
  itemId: string;
  decision: "aprovado" | "rejeitado";
  payload: Record<string, unknown> | null;
  relatedLeadId: string | null;
  relatedOpportunityId: string | null;
}

/**
 * Fase 10 (doc 10 §6) — quem realmente EXECUTA o efeito de uma decisão de aprovação da
 * categoria 'ia'. Ouve `ai.approval.decided` (emitido por `ApprovalsService.decideItem`, via
 * `EventEmitter2.emitAsync`, aguardado antes da resposta HTTP — decisão continua síncrona
 * para o usuário). Este listener mora em `ai-agents` (que importa `ApprovalsModule`/
 * `TasksModule`/`LeadsModule`/`AiRunsModule`) exatamente para preservar a regra de módulo:
 * `approvals` nunca importa `ai-agents` de volta.
 *
 * Catálogo de `actionType` suportado nesta fase (doc 10 §3, "a decisão tem efeito real"):
 * - 'create_task': único tipo com efeito real provado de ponta a ponta (agente Qualidade do
 *   CRM sugerindo tarefa de acompanhamento sobre um lead real) — chama `TasksService.create`
 *   (nunca INSERT direto na tabela de outro módulo), `origin:'ia'`.
 * Qualquer outro `actionType` (reservado para agentes futuros, ex. `update_opportunity_stage`
 * da Inteligência de Oportunidade) cai no `default` abaixo — marca a execução como
 * `falha_execucao` com uma mensagem real, nunca falha silenciosa.
 */
@Injectable()
export class AiApprovalDecisionListener {
  private readonly logger = new Logger(AiApprovalDecisionListener.name);

  constructor(
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(LeadsService) private readonly leads: LeadsService,
  ) {}

  @OnEvent("ai.approval.decided")
  async handle(event: AiApprovalDecidedEvent): Promise<void> {
    const aiRunId = event.payload?.aiRunId as string | undefined;
    if (!aiRunId) {
      this.logger.warn(`item de aprovação 'ia' decidido sem aiRunId no payload (approvalId=${event.approvalId}, itemId=${event.itemId}) — nada para executar`);
      return;
    }

    try {
      if (event.decision === "rejeitado") {
        await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "rejeitado" });
      } else {
        await this.executeApprovedAction(event, aiRunId);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`falha ao executar efeito real da decisão 'ia' (aiRunId=${aiRunId}): ${message}`);
      await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "falha_execucao", errorMessage: message }).catch(() => undefined);
    } finally {
      if (event.relatedLeadId) {
        await this.leads.setAiSuggestionPending(event.tenantContext, event.relatedLeadId, false).catch(() => undefined);
      }
    }
  }

  private async executeApprovedAction(event: AiApprovalDecidedEvent, aiRunId: string): Promise<void> {
    const actionType = event.payload?.actionType as string | undefined;
    const actionArgs = (event.payload?.actionArgs as Record<string, unknown> | undefined) ?? {};

    if (actionType === "create_task") {
      const title = String(actionArgs.title ?? "Tarefa sugerida por IA");
      const description = actionArgs.description ? String(actionArgs.description) : undefined;
      const dueInDays = typeof actionArgs.dueInDays === "number" ? actionArgs.dueInDays : undefined;
      const dueAt = dueInDays ? new Date(Date.now() + dueInDays * 86_400_000).toISOString() : undefined;

      const task = await this.tasks.create(event.tenantContext, event.viewerEmail, {
        title,
        description,
        dueAt,
        opportunityId: typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : event.relatedOpportunityId ?? undefined,
        origin: "ia",
      });

      await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "executado", output: { createdTaskId: task.id, title } });
      return;
    }

    await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "falha_execucao", errorMessage: `actionType real não implementado nesta fase: '${actionType}'` });
  }
}
