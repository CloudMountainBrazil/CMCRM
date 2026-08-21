import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { TenantContext } from "db";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { LeadsService } from "../leads/leads.service.js";
import {
  AiActionExecutorService,
  type AiActionExecutionContext,
} from "../ai-action-execution/ai-action-executor.service.js";

interface AiApprovalDecidedEvent {
  tenantContext: TenantContext;
  viewerEmail: string;
  approvalId: string;
  itemId: string;
  decision: "aprovado" | "rejeitado";
  payload: Record<string, unknown> | null;
  relatedLeadId: string | null;
  relatedOpportunityId: string | null;
  /** doc 12 §3 Fase 13 — alvo real do agente Comunicação (communications não liga a lead/oportunidade). */
  relatedCompanyId: string | null;
}

/**
 * Fase 10 (doc 10 §6) — quem reage à decisão humana de uma aprovação da categoria 'ia'. Ouve
 * `ai.approval.decided` (emitido por `ApprovalsService.decideItem`, via
 * `EventEmitter2.emitAsync`, aguardado antes da resposta HTTP — decisão continua síncrona para
 * o usuário). Este listener mora em `ai-agents` (que importa `TasksModule`/`LeadsModule`/
 * `AiRunsModule`) exatamente para preservar a regra de módulo: `approvals` nunca importa
 * `ai-agents` de volta.
 *
 * Fase 1 do doc 20 — o EFEITO real de cada `actionType` saiu daqui para
 * `AiActionExecutorService` (`ai-action-execution`), porque a mesma ação passou a ter dois
 * caminhos: sob aprovação (este) e automático (`AiAutomaticActionService`). O catálogo de
 * `actionType`, os executores e as três correções de segurança que eles carregam vivem lá, em
 * um só lugar; aqui ficou o que é específico da APROVAÇÃO: traduzir o evento em contexto de
 * execução, gravar o resultado no `ai_run` e limpar a pendência do lead.
 *
 * O que este listener grava e o executor não: `approvalId` real e `performedByUserId` — o
 * `users.id` de quem APROVOU (o consentimento explícito que autorizou o efeito), nunca um id
 * ligado à IA. No caminho automático os dois são `null`, e essa é a diferença que a trilha
 * precisa registrar.
 */
@Injectable()
export class AiApprovalDecisionListener {
  private readonly logger = new Logger(AiApprovalDecisionListener.name);

  constructor(
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(AiActionExecutorService) private readonly executor: AiActionExecutorService,
  ) {}

  @OnEvent("ai.approval.decided")
  async handle(event: AiApprovalDecidedEvent): Promise<void> {
    const aiRunId = event.payload?.aiRunId as string | undefined;
    if (!aiRunId) {
      this.logger.warn(
        `item de aprovação 'ia' decidido sem aiRunId no payload (approvalId=${event.approvalId}, itemId=${event.itemId}) — nada para executar`,
      );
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
      this.logger.error(
        `falha ao executar efeito real da decisão 'ia' (aiRunId=${aiRunId}): ${message}`,
      );
      await this.aiRuns
        .complete(event.tenantContext, aiRunId, { status: "falha_execucao", errorMessage: message })
        .catch(() => undefined);
    } finally {
      if (event.relatedLeadId) {
        await this.leads
          .setAiSuggestionPending(event.tenantContext, event.relatedLeadId, false)
          .catch(() => undefined);
      }
    }
  }

  private async executeApprovedAction(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
  ): Promise<void> {
    const actionType = event.payload?.actionType as string | undefined;
    const actionArgs = (event.payload?.actionArgs as Record<string, unknown> | undefined) ?? {};
    const result = await this.executor.execute(
      this.toExecutionContext(event),
      aiRunId,
      actionType,
      actionArgs,
    );
    await this.aiRuns.complete(
      event.tenantContext,
      aiRunId,
      result.status === "executado"
        ? { status: "executado", output: result.output ?? {} }
        : { status: "falha_execucao", errorMessage: result.errorMessage ?? "" },
    );
  }

  private toExecutionContext(event: AiApprovalDecidedEvent): AiActionExecutionContext {
    return {
      tenantContext: event.tenantContext,
      viewerEmail: event.viewerEmail,
      approvalId: event.approvalId,
      relatedLeadId: event.relatedLeadId,
      relatedOpportunityId: event.relatedOpportunityId,
      relatedCompanyId: event.relatedCompanyId,
      performedByUserId: event.tenantContext.actorUserId ?? null,
      // Fase 1 do doc 20, entregável 4 — a comunicação real que o agente leu, quando o worker a
      // gravou no payload da aprovação. Aprovações criadas antes desta fase não têm o campo, e
      // o executor cai no comportamento antigo (a mais recente da empresa) de propósito.
      communicationId:
        typeof event.payload?.communicationId === "string" ? event.payload.communicationId : null,
    };
  }
}
