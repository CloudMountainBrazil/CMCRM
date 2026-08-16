import { Inject, Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { TenantContext } from "db";
import { AccountObjectionsService } from "../account-objections/account-objections.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { CommunicationsService } from "../communications/communications.service.js";
import { PERSON_DECISION_ROLES } from "../people/dto/create-person.dto.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import { TasksService } from "../tasks/tasks.service.js";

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

/** Sub-forma comum de contato usada tanto em `sync_meeting_to_crm.newContacts[]` quanto em `draft_communication_reply.newContact`. */
interface AiNewContactArgs {
  name?: unknown;
  title?: unknown;
  email?: unknown;
  phone?: unknown;
  role?: unknown;
}

const MAX_MEETING_ACTION_ITEMS = 20;
const MAX_NEW_CONTACTS = 10;
const MAX_OBJECTIONS = 10;

/**
 * Fase 10 (doc 10 §6) — quem realmente EXECUTA o efeito de uma decisão de aprovação da
 * categoria 'ia'. Ouve `ai.approval.decided` (emitido por `ApprovalsService.decideItem`, via
 * `EventEmitter2.emitAsync`, aguardado antes da resposta HTTP — decisão continua síncrona
 * para o usuário). Este listener mora em `ai-agents` (que importa `ApprovalsModule`/
 * `TasksModule`/`LeadsModule`/`AiRunsModule`) exatamente para preservar a regra de módulo:
 * `approvals` nunca importa `ai-agents` de volta.
 *
 * Catálogo de `actionType` suportado (doc 10 §3 + doc 12 §3 Fase 17 + doc 14 Fase 7, "a decisão
 * tem efeito real"), cada um com executor real próprio, nunca INSERT/UPDATE direto na tabela de
 * outro módulo — sempre via serviço do módulo dono (exceção documentada: `account_objections`
 * não tem serviço dono ainda nesta fase, INSERT direto aqui mesmo, ver `createObjection`):
 * - 'create_task' (Fase 10): agente Qualidade do CRM (fallback quando não resolve sozinho) —
 *   `TasksService.create`, `origin:'ia'`.
 * - 'update_lead_field' (Fase 17): agente Qualidade do CRM resolveu `contact_name` sozinho com
 *   dado real já enriquecido (Fases 15/16) — `LeadsService.update`.
 * - 'create_meeting_action_items' (Fase 17): agente Reuniões, um item de ação real de uma
 *   reunião real vira UMA tarefa real cada — `TasksService.create` por item, `origin:'reuniao'`.
 *   Mantido por compatibilidade retroativa (dado histórico/teste); prompts novos usam
 *   `sync_meeting_to_crm`.
 * - 'mark_opportunity_at_risk' (Fase 17): agente Inteligência de Oportunidade (risco real na
 *   própria oportunidade alvo) ou Gestor Comercial (concentração real de pipeline, oportunidade
 *   explícita em `actionArgs.opportunityId`) — `OpportunitiesService.update`, acrescenta o
 *   motivo real a `opportunities.risks` (campo já existente desde o Gate F, nunca sobrescreve).
 * - 'draft_communication_reply' (Fase 13, ampliado na Fase 7 do doc 14): agente Comunicação,
 *   reação real à 1ª mensagem de uma thread nova — persiste o rascunho aprovado como NOTA
 *   INTERNA real na comunicação mais recente da empresa (`CommunicationsService.sendMessage`,
 *   nunca envia de verdade). Seções opcionais adicionais: `contactUpdate` (telefone/cargo
 *   divergente, Fase 14 Tema 3), `newContact`/`task`/`objection` (Fase 7 do doc 14) — mesmos
 *   helpers compartilhados de `sync_meeting_to_crm`, nunca duplicados.
 * - 'sync_meeting_to_crm' (Fase 7 do doc 14): agente Reuniões, actionType COMPOSTO — items
 *   (tarefas reais), newContacts, objections e stageChangeSuggestion, um `approval_item`
 *   granular por sub-ação (ver `ai-agent-trigger.ts`/`activities.ts` para como a aprovação é
 *   montada). Falha PARCIAL de uma sub-ação (ex. `moveStage` rejeitando por faltar
 *   `nextAction`) nunca derruba as demais — cada sub-ação roda isolada, dentro de um try/catch
 *   próprio, e o resultado final lista o que falhou em `output.failures` sem usar um status
 *   novo não reconhecido pelo resto do produto (`status` continua `'executado'` quando pelo
 *   menos uma sub-ação real teve sucesso).
 * Qualquer outro `actionType` cai no `default` no final — marca a execução como
 * `falha_execucao` com uma mensagem real, nunca falha silenciosa.
 *
 * --- Fase 7 do doc 14 — "desfazer ação de IA" (`ai_action_undo_log`, migration 0057) --------
 * Toda sub-ação real gravada por este listener (exceto a criação de tarefa, que já grava sua
 * própria entrada dentro de `TasksService.create` quando `origin` é `'ia'`/`'reuniao'` — ver
 * `tasks.service.ts`) chama `this.aiRuns.recordUndoLog(...)` logo depois do efeito real ter
 * sucesso. `performedByUserId` é sempre `event.tenantContext.actorUserId` — o `users.id` real
 * de quem APROVOU a sugestão (o consentimento explícito que autorizou o efeito), não um id
 * ligado à IA.
 *
 * --- Decomposição (doc 18 §2 Fase 1, item 3) -------------------------------------------------
 * `executeApprovedAction` e `executeSyncMeetingToCrm` chegaram a complexidade cognitiva 131/76
 * (limite do linter é 15) por acumularem, cada um, todos os ramos/sub-ações inline. Cada
 * `actionType` e cada sub-ação de `sync_meeting_to_crm`/`draft_communication_reply` agora é um
 * método próprio; `executeApprovedAction` e `executeSyncMeetingToCrm` só orquestram. Refatoração
 * comportamental-preservada: a suíte de 35 testes (cada ramo, cada regressão de segurança, cada
 * caso de borda) já existia e ficou verde antes e depois, sem alterar um único assert.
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
    @Inject(AccountObjectionsService) private readonly accountObjections: AccountObjectionsService,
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

  /** Fase 7 do doc 14 — grava a entrada de undo com `performedByUserId` já resolvido do evento. */
  private async recordUndo(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    params: {
      actionType: string;
      entityTable: string;
      entityId: string;
      undoPayload: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.aiRuns.recordUndoLog(event.tenantContext, {
      aiRunId,
      approvalId: event.approvalId,
      actionType: params.actionType,
      entityTable: params.entityTable,
      entityId: params.entityId,
      undoPayload: params.undoPayload,
      performedByUserId: event.tenantContext.actorUserId ?? null,
    });
  }

  /**
   * Fase 7 do doc 14 — criação de pessoa compartilhada entre `sync_meeting_to_crm.newContacts[]`
   * e `draft_communication_reply.newContact`. `role`, quando presente, só vira `decisionRole`
   * se bater EXATAMENTE com um valor real de `PERSON_DECISION_ROLES` — um valor livre do modelo
   * que não bate é descartado (nunca gravado como está, `@IsIn` do DTO rejeitaria mesmo).
   * Grava a entrada de undo e retorna o id da pessoa criada, ou `null` se `name` estava vazio.
   */
  private async createContactFromAi(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionType: string,
    companyId: string,
    raw: AiNewContactArgs,
  ): Promise<string | null> {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name) return null;
    const role = typeof raw.role === "string" ? raw.role : undefined;
    const decisionRole =
      role && (PERSON_DECISION_ROLES as readonly string[]).includes(role)
        ? (role as (typeof PERSON_DECISION_ROLES)[number])
        : undefined;
    const email = typeof raw.email === "string" ? raw.email.trim() : "";
    const phone = typeof raw.phone === "string" ? raw.phone.trim() : "";
    const person = await this.people.create(event.tenantContext, {
      name,
      title: typeof raw.title === "string" ? raw.title : undefined,
      emails: email ? [email] : undefined,
      phones: phone ? [phone] : undefined,
      decisionRole,
      companyId,
    });
    await this.recordUndo(event, aiRunId, {
      actionType,
      entityTable: "people",
      entityId: person.id,
      undoPayload: { personId: person.id },
    });
    return person.id;
  }

  /**
   * Fase 7 do doc 14 — via `AccountObjectionsService` (módulo novo, minimalista de propósito —
   * ver comentário no próprio serviço). `source_meeting_id` fica sempre `null` nesta fase: a
   * aprovação (`approvals`) não carrega o id da reunião específica que originou a sugestão (só
   * `related_opportunity_id`/`related_company_id`) — religar isso exigiria uma coluna nova em
   * `approvals` (`related_meeting_id`) e threading até aqui, fora do escopo mínimo desta fase;
   * o vínculo real que EXISTE é por oportunidade/empresa.
   */
  private async createObjectionFromAi(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionType: string,
    params: {
      text: string;
      companyId: string;
      opportunityId: string | null;
      sourceType: "reuniao" | "email";
    },
  ): Promise<string> {
    const objection = await this.accountObjections.create(event.tenantContext, {
      companyId: params.companyId,
      opportunityId: params.opportunityId,
      sourceType: params.sourceType,
      sourceMeetingId: null,
      sourceCommunicationId: null,
      text: params.text,
      aiRunId,
      createdByUserId: event.tenantContext.actorUserId ?? null,
    });
    await this.recordUndo(event, aiRunId, {
      actionType,
      entityTable: "account_objections",
      entityId: objection.id,
      undoPayload: { objectionId: objection.id },
    });
    return objection.id;
  }

  /** Dispatcher — cada `actionType` tem executor próprio (doc 18 §2 Fase 1, item 3). */
  private async executeApprovedAction(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
  ): Promise<void> {
    const actionType = event.payload?.actionType as string | undefined;
    const actionArgs = (event.payload?.actionArgs as Record<string, unknown> | undefined) ?? {};

    switch (actionType) {
      case "create_task":
        await this.executeCreateTask(event, aiRunId, actionArgs);
        return;
      case "update_lead_field":
        await this.executeUpdateLeadField(event, aiRunId, actionArgs);
        return;
      case "create_meeting_action_items":
        await this.executeCreateMeetingActionItems(event, aiRunId, actionArgs);
        return;
      case "mark_opportunity_at_risk":
        await this.executeMarkOpportunityAtRisk(event, aiRunId, actionArgs);
        return;
      case "draft_communication_reply":
        await this.executeDraftCommunicationReply(event, aiRunId, actionArgs);
        return;
      case "sync_meeting_to_crm":
        await this.executeSyncMeetingToCrm(event, aiRunId, actionArgs);
        return;
      default:
        await this.aiRuns.complete(event.tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: `actionType real não implementado: '${actionType}'`,
        });
    }
  }

  private async executeCreateTask(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<void> {
    const title = String(actionArgs.title ?? "Tarefa sugerida por IA");
    const description = actionArgs.description ? String(actionArgs.description) : undefined;
    const dueInDays = typeof actionArgs.dueInDays === "number" ? actionArgs.dueInDays : undefined;
    const dueAt = dueInDays
      ? new Date(Date.now() + dueInDays * 86_400_000).toISOString()
      : undefined;

    // CMCRM-P3-010 (Fase 3, segurança — Médio): mesma classe de bug já corrigida em
    // `mark_opportunity_at_risk` (achado ALTO da Fase 2, ver `executeMarkOpportunityAtRisk`) --
    // `event.relatedOpportunityId` (dado confiável, já escopado, é o que o humano viu no
    // card aprovado) precisa ter precedência sobre `actionArgs.opportunityId`
    // (controlado pelo LLM, que por sua vez pode ser influenciado por conteúdo externo
    // não confiável via `get_latest_inbound_message`) -- nunca o contrário.
    const task = await this.tasks.create(
      event.tenantContext,
      event.viewerEmail,
      {
        title,
        description,
        dueAt,
        opportunityId:
          event.relatedOpportunityId ??
          (typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : undefined),
        origin: "ia",
      },
      { aiRunId, approvalId: event.approvalId, actionType: "create_task" },
    );

    await this.aiRuns.complete(event.tenantContext, aiRunId, {
      status: "executado",
      output: { createdTaskId: task.id, title },
    });
  }

  private async executeUpdateLeadField(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<void> {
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
    // Fase 7 do doc 14 — captura o valor REAL anterior antes de sobrescrever, para
    // `ai_action_undo_log.undo_payload` carregar o suficiente para reverter (sem isto, um
    // "desfazer" não teria para onde voltar).
    const before = await this.leads.findById(event.tenantContext, event.viewerEmail, leadId);
    const previousValue = before.contactName ?? null;
    const updated = await this.leads.update(event.tenantContext, event.viewerEmail, leadId, {
      contactName: value,
    });
    await this.recordUndo(event, aiRunId, {
      actionType: "update_lead_field",
      entityTable: "leads",
      entityId: updated.id,
      undoPayload: { leadId: updated.id, field: "contact_name", previousValue },
    });
    await this.aiRuns.complete(event.tenantContext, aiRunId, {
      status: "executado",
      output: { updatedField: "contact_name", value, leadId: updated.id },
    });
  }

  private async executeCreateMeetingActionItems(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<void> {
    // Achado BAIXO da revisão de segurança desta fase: sem teto, uma lista anormalmente
    // grande vinda do LLM criaria N tarefas reais sequenciais dentro do handler síncrono de
    // `ai.approval.decided` (aguardado antes da resposta HTTP da decisão) — cap real, mesmo
    // espírito de "um item real por ação de reunião real", nunca centenas.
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
      const task = await this.tasks.create(
        event.tenantContext,
        event.viewerEmail,
        {
          title,
          description,
          dueAt,
          opportunityId: event.relatedOpportunityId ?? undefined,
          origin: "reuniao",
        },
        { aiRunId, approvalId: event.approvalId, actionType: "create_meeting_action_items" },
      );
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
  }

  private async executeMarkOpportunityAtRisk(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<void> {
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
    let mutated = false;
    if (!risks.includes(reason)) {
      await this.opportunities.update(event.tenantContext, event.viewerEmail, opportunityId, {
        risks: [...risks, reason],
      });
      mutated = true;
    }
    // Só grava undo quando algo de fato mudou — reason já presente é um no-op real, nada a
    // desfazer (evitaria um "desfazer" que remove um risco que já existia antes desta execução).
    if (mutated) {
      await this.recordUndo(event, aiRunId, {
        actionType: "mark_opportunity_at_risk",
        entityTable: "opportunities",
        entityId: opportunityId,
        undoPayload: { opportunityId, addedRisk: reason },
      });
    }
    await this.aiRuns.complete(event.tenantContext, aiRunId, {
      status: "executado",
      output: { markedAtRiskOpportunityId: opportunityId, reason },
    });
  }

  private async executeDraftCommunicationReply(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<void> {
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
    const failures: string[] = [];

    // --- Fase 7 do doc 14 — três extrações novas, mesmos helpers de sync_meeting_to_crm ----
    // `applyDraftReplyContactUpdate` NÃO tem try/catch próprio de propósito: ao contrário das
    // outras 3 sub-seções, uma falha aqui sempre derrubava a execução inteira (bug preservado
    // na decomposição — comportamento idêntico ao arquivo original, nunca "corrigido de
    // passagem" sem prova/decisão explícita).
    await this.applyDraftReplyContactUpdate(
      event,
      aiRunId,
      actionArgs,
      communication.contactEmail,
      companyId,
      output,
    );
    await this.applyDraftReplyNewContact(event, aiRunId, actionArgs, companyId, output, failures);
    await this.applyDraftReplyTask(event, aiRunId, actionArgs, companyId, output, failures);
    await this.applyDraftReplyObjection(event, aiRunId, actionArgs, companyId, output, failures);

    if (failures.length > 0) output.failures = failures;
    await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "executado", output });
  }

  private async applyDraftReplyContactUpdate(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    realContactEmail: string | null,
    companyId: string,
    output: Record<string, unknown>,
  ): Promise<void> {
    const contactUpdate = actionArgs.contactUpdate as
      { email?: unknown; name?: unknown; field?: unknown; value?: unknown } | undefined;
    if (
      !contactUpdate ||
      typeof contactUpdate.email !== "string" ||
      typeof contactUpdate.field !== "string" ||
      typeof contactUpdate.value !== "string"
    ) {
      return;
    }

    // Achado de segurança desta fase (mesmo raciocínio ALTO já corrigido para
    // `actionArgs.opportunityId` em `executeMarkOpportunityAtRisk`): `contactUpdate.email` vem
    // do MODELO — nunca aplicar sem conferir contra o remetente REAL confirmado no banco
    // (`communication.contactEmail`). Um e-mail alucinado/manipulado que não bate com o
    // remetente real da mensagem lida nunca grava nada — falha real e visível, não um 500 nem
    // uma gravação silenciosa.
    if (
      realContactEmail &&
      realContactEmail.toLowerCase() === contactUpdate.email.toLowerCase() &&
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
      // Fase 7 do doc 14 — undo_payload não carrega o valor anterior aqui: `phone` é MERGE
      // (não substituição, `PeopleService.applyApprovedContactField`), então "o valor
      // anterior" não é um único campo revertível sem também saber remover só o telefone
      // adicionado; limitação documentada, mesmo espírito de `{personId}` já usado para
      // contato novo — reverter esta sub-ação específica fica para quando a UI de desfazer
      // (outra frente desta fase) tratar merge de array como um caso à parte.
      await this.recordUndo(event, aiRunId, {
        actionType: "draft_communication_reply",
        entityTable: "people",
        entityId: updatedPerson.id,
        undoPayload: { personId: updatedPerson.id, field: contactUpdate.field },
      });
    } else {
      this.logger.warn(
        `draft_communication_reply: contactUpdate.email ('${contactUpdate.email}') não bate com o remetente real da comunicação (aiRunId=${aiRunId}) — ignorado, só o rascunho foi aplicado`,
      );
      output.contactUpdateIgnored = true;
    }
  }

  private async applyDraftReplyNewContact(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const newContact = actionArgs.newContact as AiNewContactArgs | undefined;
    if (!newContact) return;
    try {
      const personId = await this.createContactFromAi(
        event,
        aiRunId,
        "draft_communication_reply",
        companyId,
        newContact,
      );
      if (personId) output.createdContactId = personId;
    } catch (err) {
      failures.push(`newContact: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async applyDraftReplyTask(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const task = actionArgs.task as
      { title?: unknown; description?: unknown; dueInDays?: unknown } | undefined;
    if (!task) return;
    const title = typeof task.title === "string" ? task.title.trim() : "";
    if (!title) return;
    try {
      const dueInDays = typeof task.dueInDays === "number" ? task.dueInDays : undefined;
      const dueAt = dueInDays
        ? new Date(Date.now() + dueInDays * 86_400_000).toISOString()
        : undefined;
      const createdTask = await this.tasks.create(
        event.tenantContext,
        event.viewerEmail,
        {
          title,
          description: typeof task.description === "string" ? task.description : undefined,
          dueAt,
          opportunityId: event.relatedOpportunityId ?? undefined,
          companyId,
          origin: "ia",
        },
        { aiRunId, approvalId: event.approvalId, actionType: "draft_communication_reply" },
      );
      output.createdTaskId = createdTask.id;
    } catch (err) {
      failures.push(`task: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async applyDraftReplyObjection(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const objection = actionArgs.objection as { text?: unknown } | undefined;
    if (!objection) return;
    const text = typeof objection.text === "string" ? objection.text.trim() : "";
    if (!text) return;
    try {
      const objectionId = await this.createObjectionFromAi(
        event,
        aiRunId,
        "draft_communication_reply",
        {
          text,
          companyId,
          opportunityId: event.relatedOpportunityId ?? null,
          sourceType: "email",
        },
      );
      output.createdObjectionId = objectionId;
    } catch (err) {
      failures.push(`objection: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Fase 7 do doc 14 — executor de `sync_meeting_to_crm`, o actionType COMPOSTO do agente
   * Reuniões (decisão de arquitetura do plano: `propose_suggestion` é terminal, uma execução só
   * propõe uma vez, então todas as seções reais viajam juntas na MESMA aprovação). Cada
   * sub-ação roda isolada — uma falha em uma (ex. `moveStage` rejeitando a mudança de etapa por
   * faltar `nextAction`) nunca derruba as outras.
   */
  private async executeSyncMeetingToCrm(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<void> {
    const opportunityId = event.relatedOpportunityId;
    if (!opportunityId) {
      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "falha_execucao",
        errorMessage: "sync_meeting_to_crm: aprovação sem oportunidade relacionada",
      });
      return;
    }

    let opportunity;
    try {
      opportunity = await this.opportunities.findById(
        event.tenantContext,
        event.viewerEmail,
        opportunityId,
      );
    } catch {
      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "falha_execucao",
        errorMessage: "sync_meeting_to_crm: oportunidade não encontrada",
      });
      return;
    }
    const companyId = (opportunity as { companyId: string | null }).companyId;

    const output: Record<string, unknown> = {};
    const failures: string[] = [];

    await this.syncMeetingItemsToTasks(
      event,
      aiRunId,
      actionArgs,
      opportunityId,
      companyId,
      output,
      failures,
    );
    await this.syncMeetingNewContacts(event, aiRunId, actionArgs, companyId, output, failures);
    await this.syncMeetingObjections(
      event,
      aiRunId,
      actionArgs,
      opportunityId,
      companyId,
      output,
      failures,
    );
    await this.syncMeetingStageChange(
      event,
      aiRunId,
      actionArgs,
      opportunityId,
      opportunity,
      output,
      failures,
    );

    if (Object.keys(output).length === 0) {
      await this.aiRuns.complete(event.tenantContext, aiRunId, {
        status: "falha_execucao",
        errorMessage: `sync_meeting_to_crm: nenhuma sub-ação real executada com sucesso${
          failures.length ? " — " + failures.join("; ") : ""
        }`,
      });
      return;
    }

    if (failures.length > 0) output.failures = failures;
    await this.aiRuns.complete(event.tenantContext, aiRunId, { status: "executado", output });
  }

  /**
   * (1) items -> tarefas reais (mesmo formato/cap de `executeCreateMeetingActionItems`).
   * Criação de uma tarefa por item extraída em `createTaskFromMeetingItem` — o loop com
   * try/catch sozinho já batia a complexidade cognitiva permitida (achado real do lint ao
   * decompor, doc 18 §2 Fase 1, item 3).
   */
  private async syncMeetingItemsToTasks(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    opportunityId: string,
    companyId: string | null,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const rawItems = (Array.isArray(actionArgs.items) ? actionArgs.items : []).slice(
      0,
      MAX_MEETING_ACTION_ITEMS,
    );
    const createdTaskIds: string[] = [];
    for (const rawItem of rawItems) {
      const item = (rawItem ?? {}) as Record<string, unknown>;
      try {
        const taskId = await this.createTaskFromMeetingItem(
          event,
          aiRunId,
          item,
          opportunityId,
          companyId,
        );
        if (taskId) createdTaskIds.push(taskId);
      } catch (err) {
        const title = typeof item.title === "string" ? item.title.trim() : "";
        failures.push(`items['${title}']: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (createdTaskIds.length > 0) output.createdTaskIds = createdTaskIds;
  }

  /** Título vazio retorna `null` sem tentar criar nada — mesmo `continue` silencioso do original. */
  private async createTaskFromMeetingItem(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    item: Record<string, unknown>,
    opportunityId: string,
    companyId: string | null,
  ): Promise<string | null> {
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title) return null;
    const dueInDays = typeof item.dueInDays === "number" ? item.dueInDays : undefined;
    const dueAt = dueInDays
      ? new Date(Date.now() + dueInDays * 86_400_000).toISOString()
      : undefined;
    const task = await this.tasks.create(
      event.tenantContext,
      event.viewerEmail,
      {
        title,
        description: typeof item.description === "string" ? item.description : undefined,
        dueAt,
        opportunityId,
        companyId: companyId ?? undefined,
        origin: "reuniao",
      },
      { aiRunId, approvalId: event.approvalId, actionType: "sync_meeting_to_crm" },
    );
    return task.id;
  }

  /** (2) newContacts -> pessoas reais (precisa de company_id — account_objections/company_people exigem). */
  private async syncMeetingNewContacts(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string | null,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const rawContacts = (Array.isArray(actionArgs.newContacts) ? actionArgs.newContacts : []).slice(
      0,
      MAX_NEW_CONTACTS,
    );
    if (rawContacts.length > 0 && !companyId) {
      failures.push("newContacts: oportunidade sem empresa vinculada, contato não pôde ser criado");
      return;
    }
    if (!companyId) return;
    const createdPersonIds: string[] = [];
    for (const rawContact of rawContacts as AiNewContactArgs[]) {
      try {
        const personId = await this.createContactFromAi(
          event,
          aiRunId,
          "sync_meeting_to_crm",
          companyId,
          rawContact ?? {},
        );
        if (personId) createdPersonIds.push(personId);
      } catch (err) {
        failures.push(`newContacts: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (createdPersonIds.length > 0) output.createdPersonIds = createdPersonIds;
  }

  /** (3) objections -> account_objections reais (mesma exigência de company_id). */
  private async syncMeetingObjections(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    opportunityId: string,
    companyId: string | null,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const rawObjections = (Array.isArray(actionArgs.objections) ? actionArgs.objections : []).slice(
      0,
      MAX_OBJECTIONS,
    );
    if (rawObjections.length > 0 && !companyId) {
      failures.push("objections: oportunidade sem empresa vinculada, objeção não pôde ser gravada");
      return;
    }
    if (!companyId) return;
    const createdObjectionIds: string[] = [];
    for (const rawObjection of rawObjections) {
      const text =
        typeof (rawObjection as { text?: unknown })?.text === "string"
          ? (rawObjection as { text: string }).text.trim()
          : "";
      if (!text) continue;
      try {
        const objectionId = await this.createObjectionFromAi(
          event,
          aiRunId,
          "sync_meeting_to_crm",
          {
            text,
            companyId,
            opportunityId,
            sourceType: "reuniao",
          },
        );
        createdObjectionIds.push(objectionId);
      } catch (err) {
        failures.push(`objections: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (createdObjectionIds.length > 0) output.createdObjectionIds = createdObjectionIds;
  }

  /**
   * (4) stageChangeSuggestion -> moveStage real (só depois do humano ter aprovado o pacote —
   * continua respeitando "IA sugere, usuário confirma": a aprovação JÁ FOI o consentimento).
   */
  private async syncMeetingStageChange(
    event: AiApprovalDecidedEvent,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    opportunityId: string,
    opportunity: unknown,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const stageChangeSuggestion = actionArgs.stageChangeSuggestion as
      { toStageId?: unknown; toStageName?: unknown; reason?: unknown } | undefined;
    if (!stageChangeSuggestion) return;

    const toStageId =
      typeof stageChangeSuggestion.toStageId === "string" ? stageChangeSuggestion.toStageId : "";
    if (!toStageId) {
      failures.push("stageChangeSuggestion: toStageId real ausente");
      return;
    }
    const fromStageId = (opportunity as { stageId: string | null }).stageId;
    try {
      await this.opportunities.moveStage(event.tenantContext, event.viewerEmail, opportunityId, {
        stageId: toStageId,
      });
      output.movedToStageId = toStageId;
      await this.recordUndo(event, aiRunId, {
        actionType: "sync_meeting_to_crm",
        entityTable: "opportunities",
        entityId: opportunityId,
        undoPayload: { opportunityId, fromStageId, toStageId },
      });
    } catch (err) {
      // Falha PARCIAL, de propósito: `moveStage` pode rejeitar por faltar `nextAction`/
      // `expectedCloseDate` que a sugestão não trouxe — as outras sub-ações JÁ executadas
      // (tarefas/contatos/objeções) continuam válidas, nunca desfeitas por causa disso.
      failures.push(`stageChangeSuggestion: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
