import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AccountObjectionsService } from "../account-objections/account-objections.service.js";
import { DedupService } from "../dedup/dedup.service.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { CommunicationsService } from "../communications/communications.service.js";
import { PERSON_DECISION_ROLES } from "../people/dto/create-person.dto.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import { TasksService } from "../tasks/tasks.service.js";

/**
 * Fase 1 do doc 20 ("Registro automático do que aconteceu") — os executores reais de ação de
 * IA, extraídos de `ai-approval-decision.listener.ts` para que os DOIS caminhos que executam
 * uma ação usem o MESMO código:
 *
 * - **sob aprovação**: `AiApprovalDecisionListener` ouve `ai.approval.decided` e chama este
 *   serviço com o `approvalId` real de quem aprovou;
 * - **automático** (esta fase): `AiAutomaticActionService` chama o mesmo dispatcher com
 *   `approvalId: null` — que é, literalmente, o registro de que ninguém aprovou.
 *
 * **Por que extrair em vez de escrever um segundo executor.** A Fase 0 implementou o caminho
 * automático de `create_task` e `mark_opportunity_at_risk` reimplementando o efeito dentro de
 * `AiAutomaticActionService`, e registrou o motivo de parar por ali: os outros dois
 * (`create_meeting_action_items`, um lote; `sync_meeting_to_crm`, composto de quatro
 * sub-ações) só poderiam ser feitos duplicando os executores do listener. Duplicar o executor
 * de uma ação com efeito real não é dívida de estilo: é a garantia de que uma correção de
 * segurança aplicada a um caminho não chega ao outro — e este arquivo carrega três dessas
 * correções (precedência de `relatedOpportunityId` sobre `actionArgs.opportunityId`,
 * verificação do remetente real antes de `contactUpdate`, e os caps de lote). Um só executor é
 * o que mantém as três valendo nos dois caminhos.
 *
 * **A refatoração é comportamental-preservada.** Cada método abaixo é o método homônimo do
 * listener, com duas mudanças mecânicas e nenhuma de lógica: `event` virou `ctx` (mesmos
 * campos, `approvalId` agora aceita `null`), e `await this.aiRuns.complete(...)` virou um
 * `return` do MESMO objeto que era passado para `complete` — quem finaliza a execução passou a
 * ser o chamador, porque no caminho automático o `ai_run` pertence ao worker, e é ele quem
 * grava custo/tokens/provedor reais que a API não tem como saber.
 *
 * --- Fase 7 do doc 14 — "desfazer ação de IA" (`ai_action_undo_log`, migration 0057) --------
 * Toda sub-ação real gravada aqui (exceto a criação de tarefa, que já grava sua própria
 * entrada dentro de `TasksService.create` quando `origin` é `'ia'`/`'reuniao'`) chama
 * `this.aiRuns.recordUndoLog(...)` logo depois do efeito real ter sucesso.
 * `performedByUserId` é o `users.id` real de quem APROVOU (o consentimento explícito que
 * autorizou o efeito) — e é `null` no caminho automático, porque ninguém autorizou nada, o
 * que é a informação mais importante que aquela linha pode carregar.
 */

/** Sub-forma comum de contato usada tanto em `sync_meeting_to_crm.newContacts[]` quanto em `draft_communication_reply.newContact`. */
interface AiNewContactArgs {
  name?: unknown;
  title?: unknown;
  email?: unknown;
  phone?: unknown;
  role?: unknown;
}

/**
 * Fase 2 do doc 20 — os status reais de lead (`LEAD_STATUSES` do DTO). Duplicado aqui como
 * `Set` para a checagem do executor não depender de import cruzado de DTO, e conferido contra o
 * DTO real pelo teste de unidade da fase.
 */
const TRIAGE_STATUSES = new Set([
  "novo",
  "em-qualificacao",
  "qualificado",
  "descartado",
  "convertido",
]);

const MAX_MEETING_ACTION_ITEMS = 20;
const MAX_NEW_CONTACTS = 10;
const MAX_OBJECTIONS = 10;

/**
 * O que o executor precisa saber sobre a origem da ação — o mesmo conjunto de campos que
 * `AiApprovalDecidedEvent` já carregava, com `approvalId` e `performedByUserId` nulos quando
 * não houve aprovação nenhuma.
 */
export interface AiActionExecutionContext {
  tenantContext: TenantContext;
  viewerEmail: string;
  /** `null` = caminho automático (doc 20 Fase 1): a ação aconteceu sem aprovação humana. */
  approvalId: string | null;
  relatedLeadId: string | null;
  relatedOpportunityId: string | null;
  /** doc 12 §3 Fase 13 — alvo real do agente Comunicação (communications não liga a lead/oportunidade). */
  relatedCompanyId: string | null;
  /** `users.id` de quem aprovou; `null` no caminho automático. */
  performedByUserId: string | null;
  /**
   * Fase 1 do doc 20, entregável 4 — a comunicação REAL que originou a sugestão, quando o
   * gatilho a conhece. Ver `executeDraftCommunicationReply`: sem isto, o rascunho é gravado na
   * comunicação mais RECENTE da empresa, que numa empresa com e-mail e WhatsApp ativos pode
   * ser outra thread, em outro canal.
   */
  communicationId?: string | null;
}

/**
 * Um efeito real já aplicado. `revert` é o caminho de emergência do contrato de ação
 * automática (Fase 0, exigência 2): quando a entrada de desfazer não foi gravada, a ação é
 * desfeita e a execução falha alto, porque uma ação automática sem desfazer é, por definição
 * daquele contrato, uma ação que não deveria ter acontecido.
 */
export interface AiAppliedEffect {
  entityTable: string;
  entityId: string;
  revert: () => Promise<void>;
}

/**
 * O que era passado para `AiRunsService.complete`, devolvido ao chamador em vez de gravado
 * aqui — mais `effects`, que só o caminho automático usa.
 */
export interface AiActionExecutionResult {
  status: "executado" | "falha_execucao";
  output?: Record<string, unknown>;
  errorMessage?: string;
  effects: AiAppliedEffect[];
}

@Injectable()
export class AiActionExecutorService {
  private readonly logger = new Logger(AiActionExecutorService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(CommunicationsService) private readonly communications: CommunicationsService,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(AccountObjectionsService) private readonly accountObjections: AccountObjectionsService,
    @Inject(DedupService) private readonly dedup: DedupService,
  ) {}

  /** Fase 7 do doc 14 — grava a entrada de undo com `performedByUserId` já resolvido do contexto. */
  private async recordUndo(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    params: {
      actionType: string;
      entityTable: string;
      entityId: string;
      undoPayload: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.aiRuns.recordUndoLog(ctx.tenantContext, {
      aiRunId,
      approvalId: ctx.approvalId,
      actionType: params.actionType,
      entityTable: params.entityTable,
      entityId: params.entityId,
      undoPayload: params.undoPayload,
      performedByUserId: ctx.performedByUserId,
    });
  }

  /**
   * Reversão de emergência de uma linha recém-criada, pelo mesmo caminho que
   * `AiAutomaticActionService` já usava na Fase 0: DELETE direto, sem a checagem de "ninguém
   * mexeu depois" de `AiActionsService`. A diferença é deliberada — ali se desfaz uma ação que
   * um humano aprovou e que pode ter dias; aqui se desfaz uma ação de milissegundos atrás que
   * o contrato acabou de recusar deixar em pé.
   */
  private deleteEffect(
    ctx: AiActionExecutionContext,
    entityTable: "tasks" | "people" | "account_objections",
    entityId: string,
  ): AiAppliedEffect {
    return {
      entityTable,
      entityId,
      revert: async () => {
        await withTenant(this.db, ctx.tenantContext, (trx) =>
          trx.deleteFrom(entityTable).where("id", "=", entityId).execute(),
        );
      },
    };
  }

  /**
   * Fase 7 do doc 14 — criação de pessoa compartilhada entre `sync_meeting_to_crm.newContacts[]`
   * e `draft_communication_reply.newContact`. `role`, quando presente, só vira `decisionRole`
   * se bater EXATAMENTE com um valor real de `PERSON_DECISION_ROLES` — um valor livre do modelo
   * que não bate é descartado (nunca gravado como está, `@IsIn` do DTO rejeitaria mesmo).
   * Grava a entrada de undo e retorna o id da pessoa criada, ou `null` se `name` estava vazio.
   */
  private async createContactFromAi(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionType: string,
    companyId: string,
    raw: AiNewContactArgs,
    effects: AiAppliedEffect[],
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
    const person = await this.people.create(ctx.tenantContext, {
      name,
      title: typeof raw.title === "string" ? raw.title : undefined,
      emails: email ? [email] : undefined,
      phones: phone ? [phone] : undefined,
      decisionRole,
      companyId,
    });
    await this.recordUndo(ctx, aiRunId, {
      actionType,
      entityTable: "people",
      entityId: person.id,
      undoPayload: { personId: person.id },
    });
    effects.push(this.deleteEffect(ctx, "people", person.id));
    return person.id;
  }

  /**
   * Fase 7 do doc 14 — via `AccountObjectionsService` (módulo novo, minimalista de propósito —
   * ver comentário no próprio serviço). `source_meeting_id` fica sempre `null`: a aprovação
   * (`approvals`) não carrega o id da reunião específica que originou a sugestão (só
   * `related_opportunity_id`/`related_company_id`); o vínculo real que EXISTE é por
   * oportunidade/empresa.
   */
  private async createObjectionFromAi(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionType: string,
    params: {
      text: string;
      companyId: string;
      opportunityId: string | null;
      sourceType: "reuniao" | "email";
    },
    effects: AiAppliedEffect[],
  ): Promise<string> {
    const objection = await this.accountObjections.create(ctx.tenantContext, {
      companyId: params.companyId,
      opportunityId: params.opportunityId,
      sourceType: params.sourceType,
      sourceMeetingId: null,
      sourceCommunicationId: null,
      text: params.text,
      aiRunId,
      createdByUserId: ctx.performedByUserId,
    });
    await this.recordUndo(ctx, aiRunId, {
      actionType,
      entityTable: "account_objections",
      entityId: objection.id,
      undoPayload: { objectionId: objection.id },
    });
    effects.push(this.deleteEffect(ctx, "account_objections", objection.id));
    return objection.id;
  }

  /** Dispatcher — cada `actionType` tem executor próprio (doc 18 §2 Fase 1, item 3). */
  async execute(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionType: string | undefined,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    switch (actionType) {
      case "create_task":
        return this.executeCreateTask(ctx, aiRunId, actionArgs);
      case "update_lead_field":
        return this.executeUpdateLeadField(ctx, aiRunId, actionArgs);
      case "create_meeting_action_items":
        return this.executeCreateMeetingActionItems(ctx, aiRunId, actionArgs);
      case "mark_opportunity_at_risk":
        return this.executeMarkOpportunityAtRisk(ctx, aiRunId, actionArgs);
      case "draft_communication_reply":
        return this.executeDraftCommunicationReply(ctx, aiRunId, actionArgs);
      case "sync_meeting_to_crm":
        return this.executeSyncMeetingToCrm(ctx, aiRunId, actionArgs);
      case "triage_inbound_lead":
        return this.executeTriageInboundLead(ctx, aiRunId, actionArgs);
      case "merge_duplicate_company":
        return this.executeMergeDuplicateCompany(ctx, aiRunId, actionArgs);
      default:
        return {
          status: "falha_execucao",
          errorMessage: `actionType real não implementado: '${actionType}'`,
          effects: [],
        };
    }
  }

  private async executeCreateTask(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const title = String(actionArgs.title ?? "Tarefa sugerida por IA");
    const description = actionArgs.description ? String(actionArgs.description) : undefined;
    const dueInDays = typeof actionArgs.dueInDays === "number" ? actionArgs.dueInDays : undefined;
    const dueAt = dueInDays
      ? new Date(Date.now() + dueInDays * 86_400_000).toISOString()
      : undefined;

    // CMCRM-P3-010 (Fase 3, segurança — Médio): mesma classe de bug já corrigida em
    // `mark_opportunity_at_risk` (achado ALTO da Fase 2, ver `executeMarkOpportunityAtRisk`) --
    // `ctx.relatedOpportunityId` (dado confiável, já escopado, é o que o humano viu no card
    // aprovado) precisa ter precedência sobre `actionArgs.opportunityId` (controlado pelo LLM,
    // que por sua vez pode ser influenciado por conteúdo externo não confiável via
    // `get_latest_inbound_message`) -- nunca o contrário.
    const task = await this.tasks.create(
      ctx.tenantContext,
      ctx.viewerEmail,
      {
        title,
        description,
        dueAt,
        opportunityId:
          ctx.relatedOpportunityId ??
          (typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : undefined),
        origin: "ia",
      },
      {
        aiRunId,
        approvalId: ctx.approvalId,
        performedByUserId: ctx.performedByUserId,
        actionType: "create_task",
      },
    );

    return {
      status: "executado",
      output: { createdTaskId: task.id, title },
      effects: [this.deleteEffect(ctx, "tasks", task.id)],
    };
  }

  /**
   * Fase 1 do doc 20, entregável 3(b) — o achado A09 do §5.0, e o mais contraintuitivo do
   * programa. `update_lead_field` é o `actionType` de maior taxa aparente do inventário (67/67)
   * e o desfazer recusava 39 de 39 entradas reais, porque o caso de uso do agente Qualidade do
   * CRM é PREENCHER um `contact_name` que estava vazio: `previousValue` é `null`, e voltar ao
   * vazio não era expressável.
   *
   * O que mudou nesta fase é do outro lado — `UpdateLeadDto.contactName` ganhou a semântica de
   * limpar campo (`null`) que faltava, e `AiActionsService.undoLeadFieldChange` passou a saber
   * usá-la. Este executor continua gravando `previousValue` exatamente como sempre gravou; o
   * que era irreversível na prática passou a reverter de fato, sem inventar valor nenhum.
   */
  private async executeUpdateLeadField(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const field = actionArgs.field;
    const value = typeof actionArgs.value === "string" ? actionArgs.value.trim() : "";
    if (field !== "contact_name" || !value) {
      return {
        status: "falha_execucao",
        errorMessage: `update_lead_field: field/value real inválido (field=${String(field)})`,
        effects: [],
      };
    }
    const leadId = ctx.relatedLeadId;
    if (!leadId) {
      return {
        status: "falha_execucao",
        errorMessage: "update_lead_field: aprovação sem lead relacionado",
        effects: [],
      };
    }
    // Fase 7 do doc 14 — captura o valor REAL anterior antes de sobrescrever, para
    // `ai_action_undo_log.undo_payload` carregar o suficiente para reverter.
    const before = await this.leads.findById(ctx.tenantContext, ctx.viewerEmail, leadId);
    const previousValue = before.contactName ?? null;
    const updated = await this.leads.update(ctx.tenantContext, ctx.viewerEmail, leadId, {
      contactName: value,
    });
    await this.recordUndo(ctx, aiRunId, {
      actionType: "update_lead_field",
      entityTable: "leads",
      entityId: updated.id,
      undoPayload: { leadId: updated.id, field: "contact_name", previousValue },
    });
    return {
      status: "executado",
      output: { updatedField: "contact_name", value, leadId: updated.id },
      effects: [
        {
          entityTable: "leads",
          entityId: updated.id,
          revert: async () => {
            await this.leads.update(ctx.tenantContext, ctx.viewerEmail, updated.id, {
              contactName: previousValue,
            });
          },
        },
      ],
    };
  }

  private async executeCreateMeetingActionItems(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    // Achado BAIXO da revisão de segurança da Fase 17: sem teto, uma lista anormalmente grande
    // vinda do LLM criaria N tarefas reais sequenciais dentro do handler síncrono de
    // `ai.approval.decided` (aguardado antes da resposta HTTP da decisão) — cap real, mesmo
    // espírito de "um item real por ação de reunião real", nunca centenas.
    const rawItems = (Array.isArray(actionArgs.items) ? actionArgs.items : []).slice(
      0,
      MAX_MEETING_ACTION_ITEMS,
    );
    const createdTaskIds: string[] = [];
    const effects: AiAppliedEffect[] = [];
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
        ctx.tenantContext,
        ctx.viewerEmail,
        {
          title,
          description,
          dueAt,
          opportunityId: ctx.relatedOpportunityId ?? undefined,
          origin: "reuniao",
        },
        {
          aiRunId,
          approvalId: ctx.approvalId,
          performedByUserId: ctx.performedByUserId,
          actionType: "create_meeting_action_items",
        },
      );
      createdTaskIds.push(task.id);
      effects.push(this.deleteEffect(ctx, "tasks", task.id));
    }
    if (createdTaskIds.length === 0) {
      return {
        status: "falha_execucao",
        errorMessage: "create_meeting_action_items: nenhum item real válido para criar tarefa",
        effects: [],
      };
    }
    return { status: "executado", output: { createdTaskIds }, effects };
  }

  private async executeMarkOpportunityAtRisk(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const reason = typeof actionArgs.reason === "string" ? actionArgs.reason.trim() : "";
    // Achado ALTO da revisão de segurança da Fase 2: a precedência aqui estava invertida em
    // relação a `activities.ts` (que, ao CRIAR a aprovação, sempre prioriza o alvo real da
    // execução — `input.targetId` — sobre `actionArgs.opportunityId`, controlado pelo LLM).
    // Como o card de aprovação mostrado ao humano herda `ctx.relatedOpportunityId` (dado
    // confiável, já escopado), executar com `actionArgs.opportunityId` tendo prioridade podia
    // gravar risco em uma oportunidade DIFERENTE da que foi de fato revisada/aprovada (mesmo
    // tenant, mas card ≠ efeito real) — nunca ler nada não confiável primeiro.
    const opportunityId =
      ctx.relatedOpportunityId ??
      (typeof actionArgs.opportunityId === "string" ? actionArgs.opportunityId : undefined);
    if (!reason || !opportunityId) {
      return {
        status: "falha_execucao",
        errorMessage: "mark_opportunity_at_risk: reason/opportunityId real ausente",
        effects: [],
      };
    }
    const opportunity = await this.opportunities.findById(
      ctx.tenantContext,
      ctx.viewerEmail,
      opportunityId,
    );
    const risks = Array.isArray(opportunity.risks) ? (opportunity.risks as string[]) : [];
    let mutated = false;
    if (!risks.includes(reason)) {
      await this.opportunities.update(ctx.tenantContext, ctx.viewerEmail, opportunityId, {
        risks: [...risks, reason],
      });
      mutated = true;
    }
    // Só grava undo quando algo de fato mudou — reason já presente é um no-op real, nada a
    // desfazer (evitaria um "desfazer" que remove um risco que já existia antes desta execução).
    if (mutated) {
      await this.recordUndo(ctx, aiRunId, {
        actionType: "mark_opportunity_at_risk",
        entityTable: "opportunities",
        entityId: opportunityId,
        undoPayload: { opportunityId, addedRisk: reason },
      });
    }
    return {
      status: "executado",
      output: { markedAtRiskOpportunityId: opportunityId, reason },
      effects: mutated ? [this.riskEffect(ctx, opportunityId, reason)] : [],
    };
  }

  private riskEffect(
    ctx: AiActionExecutionContext,
    opportunityId: string,
    risk: string,
  ): AiAppliedEffect {
    return {
      entityTable: "opportunities",
      entityId: opportunityId,
      revert: async () => {
        const opportunity = await this.opportunities.findById(
          ctx.tenantContext,
          ctx.viewerEmail,
          opportunityId,
        );
        const current = Array.isArray(opportunity.risks) ? (opportunity.risks as string[]) : [];
        await this.opportunities.update(ctx.tenantContext, ctx.viewerEmail, opportunityId, {
          risks: current.filter((item) => item !== risk),
        });
      },
    };
  }

  private async executeDraftCommunicationReply(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const body = typeof actionArgs.body === "string" ? actionArgs.body.trim() : "";
    const companyId = ctx.relatedCompanyId;
    if (!body || !companyId) {
      return {
        status: "falha_execucao",
        errorMessage: "draft_communication_reply: body/empresa real ausente",
        effects: [],
      };
    }

    const communication = await this.resolveTargetCommunication(ctx, companyId);
    if (!communication) {
      return {
        status: "falha_execucao",
        errorMessage:
          "draft_communication_reply: nenhuma comunicação real encontrada para a empresa",
        effects: [],
      };
    }

    // Nunca envia de verdade — `kind: 'note'` (mesmo mecanismo já usado para nota interna,
    // `CommunicationsService.sendMessage`) só persiste a mensagem, sem chamar WhatsApp/SMTP.
    // "Aprovação antes do envio" (doc 01 §11.2) continua íntegra: o rascunho fica visível na
    // thread, o ENVIO real segue sendo uma ação humana separada pela tela.
    // A D02 do doc 20 torna isso permanente e vale igual nos dois canais: o WhatsApp entra
    // nesta fase pelo MESMO caminho e para no MESMO ponto.
    await this.communications.sendMessage(ctx.tenantContext, ctx.viewerEmail, communication.id, {
      body,
      kind: "note",
    });

    const output: Record<string, unknown> = {
      draftedNoteOnCommunicationId: communication.id,
      channel: communication.channel,
    };
    const failures: string[] = [];
    const effects: AiAppliedEffect[] = [];

    // --- Fase 7 do doc 14 — três extrações novas, mesmos helpers de sync_meeting_to_crm ----
    // `applyDraftReplyContactUpdate` NÃO tem try/catch próprio de propósito: ao contrário das
    // outras 3 sub-seções, uma falha aqui sempre derrubava a execução inteira (comportamento
    // preservado do arquivo original, nunca "corrigido de passagem" sem decisão explícita).
    await this.applyDraftReplyContactUpdate(
      ctx,
      aiRunId,
      actionArgs,
      communication,
      companyId,
      output,
      effects,
    );
    await this.applyDraftReplyNewContact(
      ctx,
      aiRunId,
      actionArgs,
      companyId,
      output,
      failures,
      effects,
    );
    await this.applyDraftReplyTask(ctx, aiRunId, actionArgs, companyId, output, failures, effects);
    await this.applyDraftReplyObjection(
      ctx,
      aiRunId,
      actionArgs,
      companyId,
      output,
      failures,
      effects,
    );

    if (failures.length > 0) output.failures = failures;
    return { status: "executado", output, effects };
  }

  /**
   * Fase 1 do doc 20, entregável 4 — a comunicação REAL que originou a sugestão tem precedência
   * sobre "a mais recente da empresa".
   *
   * Enquanto o produto só disparava o agente Comunicação por e-mail, as duas eram a mesma coisa
   * na prática. O WhatsApp já disparava o mesmo agente desde a Fase 13 do doc 12
   * (`ingestWhatsappMessage` -> `triggerCommunicationAgentRun`), mas nem a tool de leitura nem
   * o executor sabiam em qual conversa estavam: os dois liam "a mais recente da empresa" por
   * `last_message_at`. Numa empresa com as duas conversas ativas isso quebra de duas formas
   * reais — o agente pode LER uma thread e o executor ESCREVER em outra, e o executor roda no
   * momento da APROVAÇÃO, que pode ser horas depois, quando a "mais recente" já é outra.
   * O rascunho ia parar na conversa errada, possivelmente em outro canal, e a nota interna de
   * um atendimento de WhatsApp aparecia numa thread de e-mail.
   *
   * `communicationId` é conferido contra `relatedCompanyId` (dado confiável, já escopado) —
   * mesma disciplina de precedência aplicada a `actionArgs.opportunityId`: um id que não
   * pertence à empresa da aprovação nunca é usado. `findLatestByCompany` continua como fallback
   * para as aprovações criadas ANTES desta fase, que não carregam `communicationId` — nunca uma
   * regressão de dado histórico.
   */
  private async resolveTargetCommunication(
    ctx: AiActionExecutionContext,
    companyId: string,
  ): Promise<{
    id: string;
    contactEmail: string | null;
    contactPhone: string | null;
    channel: string;
  } | null> {
    if (ctx.communicationId) {
      const pinned = await this.communications.findForAiExecution(
        ctx.tenantContext,
        ctx.communicationId,
        companyId,
      );
      if (pinned) return pinned;
      this.logger.warn(
        `draft_communication_reply: communicationId '${ctx.communicationId}' não pertence à empresa da aprovação (companyId=${companyId}) — ignorado, seguindo pela comunicação mais recente`,
      );
    }
    return this.communications.findLatestByCompany(ctx.tenantContext, companyId);
  }

  /**
   * Fase 1 do doc 20, entregável 3(a) — o `previousValue` que faltava neste merge.
   *
   * Até esta fase a entrada de desfazer gravava só `{personId, field}`, e `AiActionsService`
   * recusava reverter (409) em vez de inventar um estado anterior — recusa honesta, e
   * registrada como `nao_reverte` no catálogo de elegibilidade. O que faltava não era coragem:
   * era o dado. `applyApprovedContactField` faz três coisas diferentes conforme o estado real
   * do CRM, e cada uma tem uma reversão diferente:
   * - **contato novo**: a pessoa não existia — reverter é apagá-la (mesmo caminho de
   *   `newContact`), e não "restaurar um campo";
   * - **`title` de contato existente**: substituição — basta guardar o título anterior, que
   *   pode legitimamente ser `null` (o contato não tinha cargo);
   * - **`phone` de contato existente**: MERGE com dedup, nunca substituição — guardar "o
   *   telefone anterior" não bastaria, porque a pessoa pode ter vários; o que reverte de fato
   *   é o array inteiro como estava antes.
   *
   * Por isso `applyApprovedContactField` passou a devolver o que fez, e o `undo_payload`
   * carrega a forma correspondente. A D02 continua valendo — `draft_communication_reply` segue
   * permanentemente fora da promoção automática — mas tornar a ação REVERSÍVEL vale por si: ela
   * acontece hoje, sob aprovação, e até agora não havia como voltar atrás.
   *
   * **WhatsApp**: `contact_email` é `null` numa thread de WhatsApp (o contato é identificado por
   * `contact_phone`), então a checagem de remetente real precisa ser por canal — comparar
   * `contactUpdate.email` com um `contact_email` nulo recusaria sempre, e o merge de contato
   * nunca aconteceria nesse canal. A verificação continua igualmente estrita: o que muda é o
   * campo real contra o qual o dado do modelo é conferido.
   */
  private async applyDraftReplyContactUpdate(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    communication: { id: string; contactEmail: string | null; contactPhone: string | null },
    companyId: string,
    output: Record<string, unknown>,
    effects: AiAppliedEffect[],
  ): Promise<void> {
    const contactUpdate = actionArgs.contactUpdate as
      | { email?: unknown; phone?: unknown; name?: unknown; field?: unknown; value?: unknown }
      | undefined;
    if (
      !contactUpdate ||
      typeof contactUpdate.field !== "string" ||
      typeof contactUpdate.value !== "string"
    ) {
      return;
    }
    if (contactUpdate.field !== "phone" && contactUpdate.field !== "title") {
      output.contactUpdateIgnored = true;
      return;
    }

    // Achado de segurança da Fase 7 do doc 14 (mesmo raciocínio ALTO já corrigido para
    // `actionArgs.opportunityId` em `executeMarkOpportunityAtRisk`): o identificador do contato
    // vem do MODELO — nunca aplicar sem conferir contra o remetente REAL confirmado no banco.
    // Um e-mail/telefone alucinado ou manipulado que não bate com o remetente real da mensagem
    // lida nunca grava nada — falha real e visível, não um 500 nem uma gravação silenciosa.
    const identity = this.resolveContactIdentity(communication, contactUpdate);
    if (!identity) {
      this.logger.warn(
        `draft_communication_reply: contactUpdate não bate com o remetente real da comunicação (aiRunId=${aiRunId}) — ignorado, só o rascunho foi aplicado`,
      );
      output.contactUpdateIgnored = true;
      return;
    }

    const applied = await this.people.applyApprovedContactField(ctx.tenantContext, companyId, {
      email: identity.email,
      phone: identity.phone,
      name: typeof contactUpdate.name === "string" ? contactUpdate.name : null,
      field: contactUpdate.field,
      value: contactUpdate.value,
    });
    output.updatedContactId = applied.person.id;
    output.updatedContactField = contactUpdate.field;

    const undoPayload: Record<string, unknown> = applied.created
      ? { personId: applied.person.id }
      : {
          personId: applied.person.id,
          field: contactUpdate.field,
          ...(contactUpdate.field === "phone"
            ? { previousPhones: applied.previousPhones }
            : { previousTitle: applied.previousTitle }),
        };

    await this.recordUndo(ctx, aiRunId, {
      actionType: "draft_communication_reply",
      entityTable: "people",
      entityId: applied.person.id,
      undoPayload,
    });

    if (applied.created) {
      effects.push(this.deleteEffect(ctx, "people", applied.person.id));
      return;
    }
    const field = contactUpdate.field;
    effects.push({
      entityTable: "people",
      entityId: applied.person.id,
      revert: async () => {
        await this.people.restoreContactField(ctx.tenantContext, applied.person.id, {
          field,
          previousPhones: applied.previousPhones,
          previousTitle: applied.previousTitle,
        });
      },
    });
  }

  /**
   * O remetente real, por canal. E-mail confere `contact_email`; WhatsApp confere
   * `contact_phone` (onde `contact_email` é sempre `null`). Só devolve identidade quando o dado
   * do modelo bate com o que está gravado — nunca "na dúvida, aplica".
   */
  private resolveContactIdentity(
    communication: { contactEmail: string | null; contactPhone: string | null },
    contactUpdate: { email?: unknown; phone?: unknown },
  ): { email: string | null; phone: string | null } | null {
    const claimedEmail = typeof contactUpdate.email === "string" ? contactUpdate.email : null;
    if (
      claimedEmail &&
      communication.contactEmail &&
      communication.contactEmail.toLowerCase() === claimedEmail.toLowerCase()
    ) {
      return { email: claimedEmail, phone: null };
    }
    const claimedPhone = typeof contactUpdate.phone === "string" ? contactUpdate.phone : null;
    if (
      claimedPhone &&
      communication.contactPhone &&
      normalizePhone(communication.contactPhone) === normalizePhone(claimedPhone)
    ) {
      return { email: null, phone: claimedPhone };
    }
    return null;
  }

  private async applyDraftReplyNewContact(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
  ): Promise<void> {
    const newContact = actionArgs.newContact as AiNewContactArgs | undefined;
    if (!newContact) return;
    try {
      const personId = await this.createContactFromAi(
        ctx,
        aiRunId,
        "draft_communication_reply",
        companyId,
        newContact,
        effects,
      );
      if (personId) output.createdContactId = personId;
    } catch (err) {
      failures.push(`newContact: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async applyDraftReplyTask(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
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
        ctx.tenantContext,
        ctx.viewerEmail,
        {
          title,
          description: typeof task.description === "string" ? task.description : undefined,
          dueAt,
          opportunityId: ctx.relatedOpportunityId ?? undefined,
          companyId,
          origin: "ia",
        },
        {
          aiRunId,
          approvalId: ctx.approvalId,
          performedByUserId: ctx.performedByUserId,
          actionType: "draft_communication_reply",
        },
      );
      output.createdTaskId = createdTask.id;
      effects.push(this.deleteEffect(ctx, "tasks", createdTask.id));
    } catch (err) {
      failures.push(`task: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async applyDraftReplyObjection(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
  ): Promise<void> {
    const objection = actionArgs.objection as { text?: unknown } | undefined;
    if (!objection) return;
    const text = typeof objection.text === "string" ? objection.text.trim() : "";
    if (!text) return;
    try {
      const objectionId = await this.createObjectionFromAi(
        ctx,
        aiRunId,
        "draft_communication_reply",
        {
          text,
          companyId,
          opportunityId: ctx.relatedOpportunityId ?? null,
          sourceType: "email",
        },
        effects,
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
   *
   * Fase 1 do doc 20: é justamente essa falha parcial tolerada que faz deste `actionType` o
   * caso mais delicado do caminho automático. Cada sub-ação grava a PRÓPRIA entrada de desfazer
   * e é revertida isoladamente — não existe "desfazer o pacote", e inventar um seria mentira de
   * interface. Por isso o contrato automático confere a entrada de desfazer de CADA efeito, não
   * uma só, e reverte exatamente os que ficaram sem rede.
   */
  private async executeSyncMeetingToCrm(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const opportunityId = ctx.relatedOpportunityId;
    if (!opportunityId) {
      return {
        status: "falha_execucao",
        errorMessage: "sync_meeting_to_crm: aprovação sem oportunidade relacionada",
        effects: [],
      };
    }

    let opportunity;
    try {
      opportunity = await this.opportunities.findById(
        ctx.tenantContext,
        ctx.viewerEmail,
        opportunityId,
      );
    } catch {
      return {
        status: "falha_execucao",
        errorMessage: "sync_meeting_to_crm: oportunidade não encontrada",
        effects: [],
      };
    }
    const companyId = (opportunity as { companyId: string | null }).companyId;

    const output: Record<string, unknown> = {};
    const failures: string[] = [];
    const effects: AiAppliedEffect[] = [];

    await this.syncMeetingItemsToTasks(
      ctx,
      aiRunId,
      actionArgs,
      opportunityId,
      companyId,
      output,
      failures,
      effects,
    );
    await this.syncMeetingNewContacts(
      ctx,
      aiRunId,
      actionArgs,
      companyId,
      output,
      failures,
      effects,
    );
    await this.syncMeetingObjections(
      ctx,
      aiRunId,
      actionArgs,
      opportunityId,
      companyId,
      output,
      failures,
      effects,
    );
    await this.syncMeetingStageChange(
      ctx,
      aiRunId,
      actionArgs,
      opportunityId,
      opportunity,
      output,
      failures,
      effects,
    );

    if (Object.keys(output).length === 0) {
      return {
        status: "falha_execucao",
        errorMessage: `sync_meeting_to_crm: nenhuma sub-ação real executada com sucesso${
          failures.length ? " — " + failures.join("; ") : ""
        }`,
        effects: [],
      };
    }

    if (failures.length > 0) output.failures = failures;
    return { status: "executado", output, effects };
  }

  /**
   * Fase 2 do doc 20 — **triagem de lead inbound**, o actionType composto do agente
   * `atendimento-inicial-whatsapp`.
   *
   * Três sub-ações, todas opcionais e cada uma com a própria entrada de desfazer:
   * - **qualificação**: `status` e `contact_name` do lead;
   * - **roteamento**: `owner_user_id`;
   * - **resposta**: rascunho como NOTA INTERNA na conversa que originou o lead — nunca enviada.
   *
   * O que separa esta triagem de uma "resposta automática" é a D02, e ela não é negociável aqui:
   * o corpo vai como `kind: 'note'`, que `CommunicationsService.sendMessage` nunca entrega ao
   * WhatsApp. O humano abre a conversa, lê o rascunho pronto e envia com um clique — o envio
   * continua sendo ato humano.
   *
   * **A qualificação e o roteamento são reversíveis por construção**: o valor anterior de cada
   * campo é lido antes da escrita e vai inteiro para o `undo_payload`, o que faz este actionType
   * nascer `reverte` — diferente de `update_lead_field`, que precisou de uma fase inteira para
   * chegar lá (achado A09).
   */
  private async executeTriageInboundLead(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const leadId = ctx.relatedLeadId;
    if (!leadId) {
      return {
        status: "falha_execucao",
        errorMessage: "triage_inbound_lead: aprovação sem lead relacionado",
        effects: [],
      };
    }

    const before = await this.leads.findById(ctx.tenantContext, ctx.viewerEmail, leadId);
    const output: Record<string, unknown> = {};
    const failures: string[] = [];
    const effects: AiAppliedEffect[] = [];

    const patch = await this.buildTriagePatch(ctx, actionArgs, before, output, failures);
    if (Object.keys(patch).length > 0) {
      const previous = {
        status: (before as { status?: string }).status ?? null,
        contactName: (before as { contactName?: string | null }).contactName ?? null,
        ownerUserId: (before as { ownerUserId?: string | null }).ownerUserId ?? null,
      };
      await this.leads.update(ctx.tenantContext, ctx.viewerEmail, leadId, patch);
      await this.recordUndo(ctx, aiRunId, {
        actionType: "triage_inbound_lead",
        entityTable: "leads",
        entityId: leadId,
        // `fields` (plural) é o que distingue este payload do de `update_lead_field`, que só
        // carrega um campo. O desfazer despacha pela chave, não pela tabela.
        undoPayload: { leadId, fields: Object.keys(patch), previous },
      });
      effects.push({
        entityTable: "leads",
        entityId: leadId,
        revert: async () => {
          await this.leads.update(ctx.tenantContext, ctx.viewerEmail, leadId, {
            status: previous.status as never,
            contactName: previous.contactName,
            ownerUserId: previous.ownerUserId,
          });
        },
      });
    }

    await this.applyTriageReply(ctx, actionArgs, output, failures);

    if (Object.keys(output).length === 0) {
      return {
        status: "falha_execucao",
        errorMessage: `triage_inbound_lead: nenhuma sub-ação real executada${
          failures.length ? " — " + failures.join("; ") : ""
        }`,
        effects: [],
      };
    }
    if (failures.length > 0) output.failures = failures;
    return { status: "executado", output, effects };
  }

  /**
   * Monta o patch do lead a partir do que o modelo propôs, conferindo CADA campo contra o que o
   * produto aceita — nada do modelo chega ao banco sem passar por aqui.
   *
   * `ownerUserId` é o caso mais sensível: um id de usuário vindo do modelo é dado não confiável,
   * e a checagem não é de formato, é de existência real — precisa ser um usuário ATIVO da mesma
   * organização. Um id alucinado, de outro tenant ou de conta desligada não roteia nada, e o
   * motivo aparece em `failures` em vez de virar um 500 ou uma gravação silenciosa.
   */
  private async buildTriagePatch(
    ctx: AiActionExecutionContext,
    actionArgs: Record<string, unknown>,
    before: unknown,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<Record<string, unknown>> {
    const patch: Record<string, unknown> = {};
    this.applyQualificationToPatch(actionArgs, before, patch, output, failures);
    await this.applyRoutingToPatch(ctx, actionArgs, patch, output, failures);
    return patch;
  }

  /** `status` e `contact_name`, conferidos contra o que o produto aceita. */
  private applyQualificationToPatch(
    actionArgs: Record<string, unknown>,
    before: unknown,
    patch: Record<string, unknown>,
    output: Record<string, unknown>,
    failures: string[],
  ): void {
    const qualification = actionArgs.qualification as
      { status?: unknown; contactName?: unknown } | undefined;
    if (!qualification) return;

    const status = typeof qualification.status === "string" ? qualification.status : "";
    if (status && !TRIAGE_STATUSES.has(status)) {
      failures.push(`qualification.status:  não é um status real de lead`);
    } else if (status) {
      patch.status = status;
      output.qualifiedStatus = status;
    }

    const contactName =
      typeof qualification.contactName === "string" ? qualification.contactName.trim() : "";
    // Só preenche o nome quando ele ainda não existe: sobrescrever um nome que um humano
    // digitou não é triagem, é perda de dado.
    if (contactName && !(before as { contactName?: string | null }).contactName) {
      patch.contactName = contactName;
      output.qualifiedContactName = contactName;
    }
  }

  /** `owner_user_id`, conferido contra a existência real do usuário — nunca contra o formato. */
  private async applyRoutingToPatch(
    ctx: AiActionExecutionContext,
    actionArgs: Record<string, unknown>,
    patch: Record<string, unknown>,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const routing = actionArgs.routing as { ownerUserId?: unknown } | undefined;
    const ownerUserId = typeof routing?.ownerUserId === "string" ? routing.ownerUserId : "";
    if (!ownerUserId) return;
    if (!(await this.isAssignableUser(ctx, ownerUserId))) {
      failures.push(`routing.ownerUserId:  não é um usuário ativo desta organização`);
      return;
    }
    patch.ownerUserId = ownerUserId;
    output.routedToUserId = ownerUserId;
  }

  private async isAssignableUser(ctx: AiActionExecutionContext, userId: string): Promise<boolean> {
    const row = await withTenant(this.db, ctx.tenantContext, (trx) =>
      trx
        .selectFrom("users")
        .select(["id"])
        .where("id", "=", userId)
        .where("status", "=", "ativo")
        .executeTakeFirst(),
    );
    return Boolean(row);
  }

  /**
   * O rascunho de resposta — e o ponto onde a D02 é aplicada, não apenas mencionada.
   * `kind: 'note'` nunca chama a Cloud API do WhatsApp (ver `CommunicationsService.sendMessage`,
   * que só entrega quando `kind === 'text'`). O rascunho fica visível na conversa, pronto para
   * um clique humano.
   */
  private async applyTriageReply(
    ctx: AiActionExecutionContext,
    actionArgs: Record<string, unknown>,
    output: Record<string, unknown>,
    failures: string[],
  ): Promise<void> {
    const reply = actionArgs.reply as { body?: unknown } | undefined;
    const body = typeof reply?.body === "string" ? reply.body.trim() : "";
    if (!body) return;
    if (!ctx.communicationId) {
      failures.push("reply: a execução não sabe em qual conversa escrever");
      return;
    }
    try {
      await this.communications.sendMessage(
        ctx.tenantContext,
        ctx.viewerEmail,
        ctx.communicationId,
        { body, kind: "note" },
      );
      output.draftedNoteOnCommunicationId = ctx.communicationId;
    } catch (err) {
      failures.push(`reply: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Fase 3 do doc 20 — **duplicata resolvida sem fila, quando o critério é objetivo**.
   *
   * O produto já separava os dois casos em `DedupService.companyDedupCandidates`:
   * - `cnpj_igual`: os dois CNPJs, normalizados, são **idênticos**. Isso é um fato, não uma
   *   semelhança — duas empresas com o mesmo CNPJ são a mesma empresa, e não há julgamento a
   *   fazer;
   * - `nome_similar`: trigrama acima de 0,6. É heurística, e heurística não resolve sozinha.
   *
   * Só o primeiro executa automaticamente, e o executor **reconfere o CNPJ no banco** antes de
   * mesclar — não confia no par que o modelo mandou. Dois ids de empresa com CNPJs diferentes
   * (ou sem CNPJ) são recusados com o motivo visível, mesma disciplina do `ownerUserId` da
   * Fase 2.
   *
   * **Por que isto é elegível pela D05**: o merge tem desfazer real e verificável —
   * `entity_merges` guarda `loser_snapshot` e `reassigned_refs`, e `DedupService.undo` recria o
   * perdedor com o MESMO id e reverte exatamente as FKs daquele merge. Não é um "desfazer" que
   * apaga: é um que reconstrói.
   */
  private async executeMergeDuplicateCompany(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
  ): Promise<AiActionExecutionResult> {
    const winnerId = typeof actionArgs.winnerId === "string" ? actionArgs.winnerId : "";
    const loserId = typeof actionArgs.loserId === "string" ? actionArgs.loserId : "";
    if (!winnerId || !loserId) {
      return {
        status: "falha_execucao",
        errorMessage: "merge_duplicate_company: winnerId/loserId real ausente",
        effects: [],
      };
    }

    const objetivo = await this.sameNormalizedTaxId(ctx, winnerId, loserId);
    if (!objetivo) {
      return {
        status: "falha_execucao",
        errorMessage:
          "merge_duplicate_company: as duas empresas não têm o MESMO CNPJ normalizado — só o critério objetivo resolve sem fila, semelhança de nome nunca",
        effects: [],
      };
    }

    const { mergeId } = await this.dedup.merge(
      ctx.tenantContext,
      ctx.viewerEmail,
      "companies",
      winnerId,
      loserId,
    );
    await this.recordUndo(ctx, aiRunId, {
      actionType: "merge_duplicate_company",
      entityTable: "entity_merges",
      entityId: mergeId,
      undoPayload: { mergeId, winnerId, loserId },
    });
    return {
      status: "executado",
      output: { mergeId, winnerId, loserId },
      effects: [
        {
          entityTable: "entity_merges",
          entityId: mergeId,
          revert: async () => {
            await this.dedup.undo(ctx.tenantContext, ctx.viewerEmail, mergeId);
          },
        },
      ],
    };
  }

  /**
   * O critério objetivo, conferido no banco: os dois CNPJs existem, não são vazios depois de
   * tirar a pontuação, e são iguais. Qualquer outra coisa não é duplicata comprovada.
   */
  private async sameNormalizedTaxId(
    ctx: AiActionExecutionContext,
    aId: string,
    bId: string,
  ): Promise<boolean> {
    const rows = await withTenant(this.db, ctx.tenantContext, (trx) =>
      trx
        .selectFrom("companies")
        .select(["id", "tax_id as taxId"])
        .where("id", "in", [aId, bId])
        .execute(),
    );
    if (rows.length !== 2) return false;
    const [a, b] = rows.map((r) => (r.taxId ?? "").replace(/\D/g, ""));
    return Boolean(a) && a === b;
  }

  /**
   * (1) items -> tarefas reais (mesmo formato/cap de `executeCreateMeetingActionItems`).
   * Criação de uma tarefa por item extraída em `createTaskFromMeetingItem` — o loop com
   * try/catch sozinho já batia a complexidade cognitiva permitida (achado real do lint ao
   * decompor, doc 18 §2 Fase 1, item 3).
   */
  private async syncMeetingItemsToTasks(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    opportunityId: string,
    companyId: string | null,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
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
          ctx,
          aiRunId,
          item,
          opportunityId,
          companyId,
        );
        if (taskId) {
          createdTaskIds.push(taskId);
          effects.push(this.deleteEffect(ctx, "tasks", taskId));
        }
      } catch (err) {
        const title = typeof item.title === "string" ? item.title.trim() : "";
        failures.push(`items['${title}']: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (createdTaskIds.length > 0) output.createdTaskIds = createdTaskIds;
  }

  /** Título vazio retorna `null` sem tentar criar nada — mesmo `continue` silencioso do original. */
  private async createTaskFromMeetingItem(
    ctx: AiActionExecutionContext,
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
      ctx.tenantContext,
      ctx.viewerEmail,
      {
        title,
        description: typeof item.description === "string" ? item.description : undefined,
        dueAt,
        opportunityId,
        companyId: companyId ?? undefined,
        origin: "reuniao",
      },
      {
        aiRunId,
        approvalId: ctx.approvalId,
        performedByUserId: ctx.performedByUserId,
        actionType: "sync_meeting_to_crm",
      },
    );
    return task.id;
  }

  /** (2) newContacts -> pessoas reais (precisa de company_id — account_objections/company_people exigem). */
  private async syncMeetingNewContacts(
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    companyId: string | null,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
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
          ctx,
          aiRunId,
          "sync_meeting_to_crm",
          companyId,
          rawContact ?? {},
          effects,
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
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    opportunityId: string,
    companyId: string | null,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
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
          ctx,
          aiRunId,
          "sync_meeting_to_crm",
          {
            text,
            companyId,
            opportunityId,
            sourceType: "reuniao",
          },
          effects,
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
    ctx: AiActionExecutionContext,
    aiRunId: string,
    actionArgs: Record<string, unknown>,
    opportunityId: string,
    opportunity: unknown,
    output: Record<string, unknown>,
    failures: string[],
    effects: AiAppliedEffect[],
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
      await this.opportunities.moveStage(ctx.tenantContext, ctx.viewerEmail, opportunityId, {
        stageId: toStageId,
      });
      output.movedToStageId = toStageId;
      await this.recordUndo(ctx, aiRunId, {
        actionType: "sync_meeting_to_crm",
        entityTable: "opportunities",
        entityId: opportunityId,
        undoPayload: { opportunityId, fromStageId, toStageId },
      });
      if (fromStageId) {
        effects.push({
          entityTable: "opportunities",
          entityId: opportunityId,
          revert: async () => {
            await this.opportunities.moveStage(ctx.tenantContext, ctx.viewerEmail, opportunityId, {
              stageId: fromStageId,
            });
          },
        });
      }
    } catch (err) {
      // Falha PARCIAL, de propósito: `moveStage` pode rejeitar por faltar `nextAction`/
      // `expectedCloseDate` que a sugestão não trouxe — as outras sub-ações JÁ executadas
      // (tarefas/contatos/objeções) continuam válidas, nunca desfeitas por causa disso.
      failures.push(`stageChangeSuggestion: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Só dígitos — o mesmo telefone chega com `+`, espaços e parênteses conforme a origem. */
function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}
