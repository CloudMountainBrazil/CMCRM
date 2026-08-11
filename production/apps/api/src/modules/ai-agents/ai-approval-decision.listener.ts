import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { TenantContext } from "db";
import { CommunicationsService } from "../communications/communications.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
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
  /** doc 12 §3 Fase 13 — alvo real do agente Comunicação (communications não liga a lead/oportunidade). */
  relatedCompanyId: string | null;
}

/**
 * Fase 10 (doc 10 §6) — quem realmente EXECUTA o efeito de uma decisão de aprovação da
 * categoria 'ia'. Ouve `ai.approval.decided` (emitido por `ApprovalsService.decideItem`, via
 * `EventEmitter2.emitAsync`, aguardado antes da resposta HTTP — decisão continua síncrona
 * para o usuário). Este listener mora em `ai-agents` (que importa `ApprovalsModule`/
 * `TasksModule`/`LeadsModule`/`AiRunsModule`) exatamente para preservar a regra de módulo:
 * `approvals` nunca importa `ai-agents` de volta.
 *
 * Catálogo de `actionType` suportado (doc 10 §3 + doc 12 §3 Fase 17, "a decisão tem efeito
 * real"), cada um com executor real próprio, nunca INSERT/UPDATE direto na tabela de outro
 * módulo — sempre via serviço do módulo dono:
 * - 'create_task' (Fase 10): agente Qualidade do CRM (fallback quando não resolve sozinho) —
 *   `TasksService.create`, `origin:'ia'`.
 * - 'update_lead_field' (Fase 17): agente Qualidade do CRM resolveu `contact_name` sozinho com
 *   dado real já enriquecido (Fases 15/16) — `LeadsService.update`.
 * - 'create_meeting_action_items' (Fase 17): agente Reuniões, um item de ação real de uma
 *   reunião real vira UMA tarefa real cada — `TasksService.create` por item, `origin:'reuniao'`
 *   (valor já existia em `TASK_ORIGINS` desde a Fase 10, nunca usado de verdade até agora).
 * - 'mark_opportunity_at_risk' (Fase 17): agente Inteligência de Oportunidade (risco real na
 *   própria oportunidade alvo) ou Gestor Comercial (concentração real de pipeline, oportunidade
 *   explícita em `actionArgs.opportunityId`) — `OpportunitiesService.update`, acrescenta o
 *   motivo real a `opportunities.risks` (campo já existente desde o Gate F, nunca sobrescreve).
 * - 'draft_communication_reply' (Fase 13): agente Comunicação, reação real à 1ª mensagem de
 *   uma thread nova — persiste o rascunho aprovado como NOTA INTERNA real na comunicação mais
 *   recente da empresa (`CommunicationsService.sendMessage(..., {kind:'note'})`, nunca envia
 *   de verdade — "aprovação antes do envio" continua íntegra, o envio real segue sendo uma
 *   ação humana separada via a tela de Comunicações). Pode trazer também `actionArgs.
 *   contactUpdate` (telefone/cargo real extraído da assinatura) — `PeopleService.
 *   applyApprovedContactField`, só quando o e-mail bate com o REMETENTE REAL confirmado
 *   (nunca confia cegamente num e-mail vindo do modelo).
 * Qualquer outro `actionType` cai no `default` no final — marca a execução como
 * `falha_execucao` com uma mensagem real, nunca falha silenciosa.
 */
@Injectable()
export class AiApprovalDecisionListener {
  private readonly logger = new Logger(AiApprovalDecisionListener.name);

  constructor(
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(CommunicationsService) private readonly communications: CommunicationsService,
    @Inject(PeopleService) private readonly people: PeopleService,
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

    if (actionType === "create_task") {
      const title = String(actionArgs.title ?? "Tarefa sugerida por IA");
      const description = actionArgs.description ? String(actionArgs.description) : undefined;
      const dueInDays = typeof actionArgs.dueInDays === "number" ? actionArgs.dueInDays : undefined;
      const dueAt = dueInDays
        ? new Date(Date.now() + dueInDays * 86_400_000).toISOString()
        : undefined;

      // CMCRM-P3-010 (Fase 3, segurança — Médio): mesma classe de bug já corrigida em
      // `mark_opportunity_at_risk` (achado ALTO da Fase 2, ver comentário abaixo) --
      // `event.relatedOpportunityId` (dado confiável, já escopado, é o que o humano viu no
      // card aprovado) precisa ter precedência sobre `actionArgs.opportunityId`
      // (controlado pelo LLM, que por sua vez pode ser influenciado por conteúdo externo
      // não confiável via `get_latest_inbound_message`) -- nunca o contrário.
      const task = await this.tasks.create(event.tenantContext, event.viewerEmail, {
        title,
        description,
        dueAt,
        opportunityId:
          event.relatedOpportunityId ??
          (typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : undefined),
        origin: "ia",
      });

      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "executado",
        output: { createdTaskId: task.id, title },
      });
      return;
    }

    if (actionType === "update_lead_field") {
      const field = actionArgs.field;
      const value = typeof actionArgs.value === "string" ? actionArgs.value.trim() : "";
      if (field !== "contact_name" || !value) {
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: `update_lead_field: field/value real inválido (field=${String(field)})`,
        });
        return;
      }
      const leadId = event.relatedLeadId;
      if (!leadId) {
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: "update_lead_field: aprovação sem lead relacionado",
        });
        return;
      }
      const updated = await this.leads.update(event.tenantContext, event.viewerEmail, leadId, {
        contactName: value,
      });
      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "executado",
        output: { updatedField: "contact_name", value, leadId: updated.id },
      });
      return;
    }

    if (actionType === "create_meeting_action_items") {
      // Achado BAIXO da revisão de segurança desta fase: sem teto, uma lista anormalmente
      // grande vinda do LLM criaria N tarefas reais sequenciais dentro do handler síncrono de
      // `ai.approval.decided` (aguardado antes da resposta HTTP da decisão) — cap real, mesmo
      // espírito de "um item real por ação de reunião real", nunca centenas.
      const MAX_MEETING_ACTION_ITEMS = 20;
      const rawItems = (Array.isArray(actionArgs.items) ? actionArgs.items : []).slice(
        0,
        MAX_MEETING_ACTION_ITEMS,
      );
      const createdTaskIds: string[] = [];
      for (const rawItem of rawItems) {
        const item = (rawItem ?? {}) as Record<string, unknown>;
        const title = typeof item.title === "string" ? item.title.trim() : "";
        if (!title) continue;
        const description = typeof item.description === "string" ? item.description : undefined;
        const dueInDays = typeof item.dueInDays === "number" ? item.dueInDays : undefined;
        const dueAt = dueInDays
          ? new Date(Date.now() + dueInDays * 86_400_000).toISOString()
          : undefined;
        const task = await this.tasks.create(event.tenantContext, event.viewerEmail, {
          title,
          description,
          dueAt,
          opportunityId: event.relatedOpportunityId ?? undefined,
          origin: "reuniao",
        });
        createdTaskIds.push(task.id);
      }
      if (createdTaskIds.length === 0) {
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: "create_meeting_action_items: nenhum item real válido para criar tarefa",
        });
        return;
      }
      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "executado",
        output: { createdTaskIds },
      });
      return;
    }

    if (actionType === "mark_opportunity_at_risk") {
      const reason = typeof actionArgs.reason === "string" ? actionArgs.reason.trim() : "";
      // Achado ALTO da revisão de segurança desta fase: a precedência aqui estava invertida em
      // relação a `activities.ts` (que, ao CRIAR a aprovação, sempre prioriza o alvo real da
      // execução — `input.targetId` — sobre `actionArgs.opportunityId`, controlado pelo LLM).
      // Como o card de aprovação mostrado ao humano herda `event.relatedOpportunityId` (dado
      // confiável, já escopado), executar com `actionArgs.opportunityId` tinha prioridade podia
      // gravar risco em uma oportunidade DIFERENTE da que foi de fato revisada/aprovada (mesmo
      // tenant, mas card ≠ efeito real) — nunca ler nada não confiável primeiro.
      const opportunityId =
        event.relatedOpportunityId ??
        (typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : undefined);
      if (!reason || !opportunityId) {
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: "mark_opportunity_at_risk: reason/opportunityId real ausente",
        });
        return;
      }
      const opportunity = await this.opportunities.findById(
        event.tenantContext,
        event.viewerEmail,
        opportunityId,
      );
      const risks = Array.isArray(opportunity.risks) ? (opportunity.risks as string[]) : [];
      if (!risks.includes(reason)) {
        await this.opportunities.update(event.tenantContext, event.viewerEmail, opportunityId, {
          risks: [...risks, reason],
        });
      }
      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "executado",
        output: { markedAtRiskOpportunityId: opportunityId, reason },
      });
      return;
    }

    if (actionType === "draft_communication_reply") {
      const body = typeof actionArgs.body === "string" ? actionArgs.body.trim() : "";
      const companyId = event.relatedCompanyId;
      if (!body || !companyId) {
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: "draft_communication_reply: body/empresa real ausente",
        });
        return;
      }

      const communication = await this.communications.findLatestByCompany(
        event.tenantContext,
        companyId,
      );
      if (!communication) {
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage:
            "draft_communication_reply: nenhuma comunicação real encontrada para a empresa",
        });
        return;
      }

      // Nunca envia de verdade — `kind: 'note'` (mesmo mecanismo já usado para nota interna,
      // `CommunicationsService.sendMessage`) só persiste a mensagem, sem chamar WhatsApp/SMTP.
      // "Aprovação antes do envio" (doc 01 §11.2) continua íntegra: o rascunho fica visível na
      // thread, o ENVIO real segue sendo uma ação humana separada pela tela de Comunicações.
      await this.communications.sendMessage(
        event.tenantContext,
        event.viewerEmail,
        communication.id,
        { body, kind: "note" },
      );

      const output: Record<string, unknown> = { draftedNoteOnCommunicationId: communication.id };

      const contactUpdate = actionArgs.contactUpdate as
        { email?: unknown; name?: unknown; field?: unknown; value?: unknown } | undefined;
      if (
        contactUpdate &&
        typeof contactUpdate.email === "string" &&
        typeof contactUpdate.field === "string" &&
        typeof contactUpdate.value === "string"
      ) {
        // Achado de segurança desta fase (mesmo raciocínio ALTO já corrigido na Fase 17 para
        // `actionArgs.opportunityId`): `contactUpdate.email` vem do MODELO — nunca aplicar sem
        // conferir contra o remetente REAL confirmado no banco (`communication.contactEmail`).
        // Um e-mail alucinado/manipulado que não bate com o remetente real da mensagem lida
        // nunca grava nada — falha real e visível, não um 500 nem uma gravação silenciosa.
        if (
          communication.contactEmail &&
          communication.contactEmail.toLowerCase() === contactUpdate.email.toLowerCase() &&
          (contactUpdate.field === "phone" || contactUpdate.field === "title")
        ) {
          const updatedPerson = await this.people.applyApprovedContactField(
            event.tenantContext,
            companyId,
            {
              email: contactUpdate.email,
              name: typeof contactUpdate.name === "string" ? contactUpdate.name : null,
              field: contactUpdate.field,
              value: contactUpdate.value,
            },
          );
          output.updatedContactId = updatedPerson.id;
          output.updatedContactField = contactUpdate.field;
        } else {
          this.logger.warn(
            `draft_communication_reply: contactUpdate.email ('${contactUpdate.email}') não bate com o remetente real da comunicação (aiRunId=${aiRunId}) — ignorado, só o rascunho foi aplicado`,
          );
          output.contactUpdateIgnored = true;
        }
      }

      await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "executado", output });
      return;
    }

    await this.aiRuns.complete(event.tenantContext, aiRunId, {
      status: "falha_execucao",
      errorMessage: `actionType real não implementado: '${actionType}'`,
    });
  }
}
