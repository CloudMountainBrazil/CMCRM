import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { AiAutonomyService } from "./ai-autonomy.service.js";
import { getActionTypeAudit, isEligibleForPromotion } from "./autonomy-catalog.js";
import type { ExecuteAutomaticActionDto } from "./dto/execute-automatic-action.dto.js";

/**
 * Fase 0 do doc 20, entregável 4 — **o contrato de ação automática**.
 *
 * Uma ação que a IA executa sem passar por aprovação humana não é um atalho: é uma promessa de
 * que o humano continua no controle DEPOIS do fato. Este serviço é o único caminho por onde
 * uma ação sem aprovação pode acontecer, e ele existe para tornar essa promessa verificável em
 * vez de aspiracional. Quatro exigências, todas checadas em runtime, nenhuma opcional:
 *
 * 1. **Origem, agente e execução gravados** — `ai_runs` (agente + trace) e o `ai_run_id` real
 *    viajam com a ação até a entrada de desfazer. Sem `aiRunId`, a chamada é recusada.
 * 2. **Entrada de desfazer, confirmada e não presumida** — depois do efeito real, o serviço
 *    RELÊ `ai_action_undo_log` e confirma que a entrada existe. Se não existir, ele desfaz a
 *    própria ação e falha alto.
 * 3. **Só o que o dono promoveu** — o `actionType` precisa estar em
 *    `ai_agent_settings.auto_action_types`, que só a decisão do dono escreve (D03). Este
 *    serviço nunca promove nada, e nunca aceita um `actionType` que não passou por lá.
 * 4. **Só o que o desfazer reverte de fato** — D05 e D02 são reavaliadas aqui, não só na tela.
 *
 * **Por que o passo 2 é o coração disto.** `AiRunsService.recordUndoLog` engole a própria
 * exceção e apenas registra o erro no log — decisão razoável no caminho de APROVAÇÃO, onde um
 * humano acabou de ver e autorizar a ação, e perder a entrada de desfazer é um aborrecimento.
 * No caminho automático a mesma falha silenciosa produz o pior estado possível do produto: a
 * ação aconteceu, ninguém a aprovou, ninguém a viu, e não há como revertê-la. Por isso aqui a
 * ausência da entrada não é tolerada — a ação é revertida e a execução falha, porque uma ação
 * automática sem desfazer é, por definição deste contrato, uma ação que não deveria ter
 * acontecido.
 *
 * **O que esta fase NÃO faz, e é de propósito**: nada dispara este serviço sozinho. A Fase 0 é
 * a única do programa que não automatiza nada (§4 do doc 20) — ela constrói o instrumento. O
 * gatilho real vem do worker Temporal, onde a proposta é montada (`infra/temporal/src/
 * activities.ts`, ramo `outcome.status === "proposto"`), e entra na Fase 1: hoje não existe
 * canal worker→API neste produto (o worker escreve direto no banco), e abrir esse canal é
 * trabalho com escopo próprio, não um detalhe de implementação a ser resolvido de passagem.
 */

/**
 * Os `actionType` que o caminho automático sabe executar HOJE. É menor que a lista de
 * elegíveis de propósito: `sync_meeting_to_crm` é composto (quatro sub-ações, cada uma com
 * executor próprio dentro de `ai-approval-decision.listener.ts`) e
 * `create_meeting_action_items` é um lote — os dois entram na Fase 1, junto do gatilho do
 * worker, e não aqui, onde virariam duplicação dos executores do listener sem nenhum chamador
 * real para exercitá-la.
 */
const SUPPORTED_ACTION_TYPES = new Set(["create_task", "mark_opportunity_at_risk"]);

/** O efeito real já aplicado, com o caminho de reversão de emergência do contrato. */
interface AppliedEffect {
  entityTable: string;
  entityId: string;
  revert: () => Promise<void>;
}

export interface AutomaticActionResult {
  actionType: string;
  agentKey: string;
  aiRunId: string;
  entityTable: string;
  entityId: string;
  undoLogId: string;
}

@Injectable()
export class AiAutomaticActionService {
  private readonly logger = new Logger(AiAutomaticActionService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAutonomyService) private readonly autonomy: AiAutonomyService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  /**
   * Exigência 3 e 4 do contrato, avaliadas antes de qualquer efeito real. Separado da execução
   * porque o worker vai precisar da MESMA resposta antes de decidir se cria a aprovação ou se
   * executa direto (Fase 1) — e a resposta precisa ser a mesma nos dois pontos, sob pena de o
   * produto ter duas noções diferentes de "isto é automático".
   */
  async resolveExecutionMode(
    tenantContext: TenantContext,
    actionType: string,
  ): Promise<"aprovacao" | "automatico"> {
    const entry = getActionTypeAudit(actionType);
    if (!entry || entry.blockedByD02 || !isEligibleForPromotion(entry)) return "aprovacao";
    if (!SUPPORTED_ACTION_TYPES.has(actionType)) return "aprovacao";
    const automatic = await this.autonomy.listAutomaticActionTypes(tenantContext);
    return automatic.has(actionType) ? "automatico" : "aprovacao";
  }

  async execute(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: ExecuteAutomaticActionDto,
  ): Promise<AutomaticActionResult> {
    const entry = getActionTypeAudit(dto.actionType);
    if (!entry) throw new BadRequestException("tipo de ação desconhecido");
    if (entry.blockedByD02) {
      throw new ForbiddenException(
        "este tipo de ação está permanentemente fora da execução automática pela decisão D02 — a IA nunca fala com o cliente sem revisão humana",
      );
    }
    if (!isEligibleForPromotion(entry)) {
      throw new ForbiddenException(
        `o desfazer deste tipo de ação não reverte de fato (D05): ${entry.undoReason}`,
      );
    }
    if (!SUPPORTED_ACTION_TYPES.has(dto.actionType)) {
      throw new BadRequestException(
        "este tipo de ação ainda não tem executor automático — só create_task e mark_opportunity_at_risk (Fase 0 do doc 20)",
      );
    }
    if (!(entry.agentKeys as string[]).includes(dto.agentKey)) {
      throw new BadRequestException(
        `o agente "${dto.agentKey}" não propõe ações do tipo "${dto.actionType}"`,
      );
    }
    if ((await this.resolveExecutionMode(tenantContext, dto.actionType)) !== "automatico") {
      throw new ForbiddenException(
        "este tipo de ação não foi promovido para automático nesta organização — a promoção é decidida pelo dono (D03)",
      );
    }

    // Exigência 1: a execução real da IA existe e é ela que carrega origem, agente e trace.
    // `mode: 'real'` porque isto tem efeito real no CRM; um dry_run nunca chega aqui.
    const run = await this.aiRuns.create(tenantContext, {
      agentKey: dto.agentKey,
      // `trigger_type` é o campo que diz de ONDE veio a execução — 'automatico' é o mesmo
      // valor que `AccountIntelligenceService` já usa para execução sem humano no gatilho, e é
      // o que separa esta linha das 'manual'/'teste-admin' de `AiAgentsService.run`.
      triggerType: "automatico",
      mode: "real",
      targetType: dto.targetType ?? null,
      targetId: dto.targetId ?? null,
      // Ninguém clicou: é essa ausência de ator humano que torna a entrada de desfazer
      // obrigatória mais abaixo, e não opcional.
      createdByUserId: null,
    });

    let effect: { entityTable: string; entityId: string; revert: () => Promise<void> };
    try {
      effect = await this.applyEffect(tenantContext, viewerEmail, run.id, dto);
    } catch (err) {
      await this.aiRuns.complete(tenantContext, run.id, {
        status: "falha_execucao",
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }

    // Exigência 2: a entrada de desfazer é CONFIRMADA relendo a tabela, nunca presumida a
    // partir de "o método de gravação foi chamado" — ele engole a própria exceção.
    const undoEntry = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("ai_action_undo_log")
        .select(["id"])
        .where("ai_run_id", "=", run.id)
        .where("entity_table", "=", effect.entityTable)
        .where("entity_id", "=", effect.entityId)
        .where("undone_at", "is", null)
        .executeTakeFirst(),
    );

    if (!undoEntry) {
      // A ação aconteceu sem rede de segurança. O contrato manda desfazer o que acabou de ser
      // feito e falhar alto — nunca deixar em pé um efeito automático irreversível.
      this.logger.error(
        `ação automática sem entrada de desfazer (actionType=${dto.actionType}, aiRunId=${run.id}, ${effect.entityTable}/${effect.entityId}) — revertendo`,
      );
      try {
        await effect.revert();
      } catch (revertErr) {
        this.logger.error(
          `falha ao reverter ação automática sem desfazer (${effect.entityTable}/${effect.entityId}): ${revertErr instanceof Error ? revertErr.message : String(revertErr)}`,
        );
      }
      await this.aiRuns.complete(tenantContext, run.id, {
        status: "falha_execucao",
        errorMessage:
          "ação automática revertida: a entrada de desfazer não foi gravada, e o contrato de ação automática não permite efeito sem reversão disponível",
      });
      throw new BadRequestException(
        "a ação automática foi revertida porque a entrada de desfazer não pôde ser gravada — nenhuma ação sem aprovação fica em pé sem poder ser desfeita",
      );
    }

    await this.aiRuns.complete(tenantContext, run.id, {
      status: "executado",
      output: {
        actionType: dto.actionType,
        executionMode: "automatico",
        entityTable: effect.entityTable,
        entityId: effect.entityId,
        undoLogId: undoEntry.id,
      },
    });

    return {
      actionType: dto.actionType,
      agentKey: dto.agentKey,
      aiRunId: run.id,
      entityTable: effect.entityTable,
      entityId: effect.entityId,
      undoLogId: undoEntry.id,
    };
  }

  /**
   * O efeito real, sempre pelo serviço dono do módulo — nunca INSERT/UPDATE direto na tabela de
   * outro módulo, mesma regra que `ai-approval-decision.listener.ts` segue. Um método por
   * `actionType`, e este só despacha: mesma disciplina que o doc 18 §2 aplicou ao listener
   * quando os ramos inline passaram do limite de complexidade do linter.
   *
   * `revert` é o caminho de emergência da exigência 2 do contrato, e faz o MESMO que
   * `AiActionsService` faria para aquela entrada.
   */
  private applyEffect(
    tenantContext: TenantContext,
    viewerEmail: string,
    aiRunId: string,
    dto: ExecuteAutomaticActionDto,
  ): Promise<AppliedEffect> {
    if (dto.actionType === "create_task") {
      return this.applyCreateTask(tenantContext, viewerEmail, aiRunId, dto);
    }
    return this.applyMarkOpportunityAtRisk(tenantContext, viewerEmail, aiRunId, dto);
  }

  private async applyCreateTask(
    tenantContext: TenantContext,
    viewerEmail: string,
    aiRunId: string,
    dto: ExecuteAutomaticActionDto,
  ): Promise<AppliedEffect> {
    const args = dto.actionArgs ?? {};
    const title = typeof args.title === "string" ? args.title.trim() : "";
    if (!title) throw new BadRequestException("create_task automático exige actionArgs.title");
    const created = await this.tasks.create(
      tenantContext,
      viewerEmail,
      {
        title,
        description: typeof args.description === "string" ? args.description : undefined,
        origin: "ia",
        companyId: typeof args.companyId === "string" ? args.companyId : undefined,
        opportunityId: typeof args.opportunityId === "string" ? args.opportunityId : undefined,
      },
      // `approvalId: null` não é omissão: é o registro de que NÃO houve aprovação — que é
      // precisamente o que distingue este caminho do outro.
      { aiRunId, approvalId: null, actionType: "create_task" },
    );
    return {
      entityTable: "tasks",
      entityId: created.id,
      revert: async () => {
        await withTenant(this.db, tenantContext, (trx) =>
          trx.deleteFrom("tasks").where("id", "=", created.id).execute(),
        );
      },
    };
  }

  /** Lê os riscos atuais da oportunidade sem depender do shape completo do detalhe. */
  private async currentRisks(
    tenantContext: TenantContext,
    viewerEmail: string,
    opportunityId: string,
  ): Promise<string[]> {
    const opportunity = await this.opportunities.findById(
      tenantContext,
      viewerEmail,
      opportunityId,
    );
    const risks = (opportunity as { risks: unknown }).risks;
    return Array.isArray(risks) ? (risks as string[]) : [];
  }

  private async applyMarkOpportunityAtRisk(
    tenantContext: TenantContext,
    viewerEmail: string,
    aiRunId: string,
    dto: ExecuteAutomaticActionDto,
  ): Promise<AppliedEffect> {
    const args = dto.actionArgs ?? {};
    const opportunityId = typeof args.opportunityId === "string" ? args.opportunityId : "";
    const risk = typeof args.risk === "string" ? args.risk.trim() : "";
    if (!opportunityId || !risk) {
      throw new BadRequestException(
        "mark_opportunity_at_risk automático exige actionArgs.opportunityId e actionArgs.risk",
      );
    }
    const before = await this.currentRisks(tenantContext, viewerEmail, opportunityId);
    if (before.includes(risk)) {
      throw new BadRequestException("este risco já consta na oportunidade — nada a fazer");
    }
    // Acrescenta ao array real, nunca sobrescreve — mesma regra do executor sob aprovação.
    await this.opportunities.update(tenantContext, viewerEmail, opportunityId, {
      risks: [...before, risk],
    });
    await this.aiRuns.recordUndoLog(tenantContext, {
      aiRunId,
      approvalId: null,
      actionType: "mark_opportunity_at_risk",
      entityTable: "opportunities",
      entityId: opportunityId,
      undoPayload: { opportunityId, addedRisk: risk },
      performedByUserId: null,
    });
    return {
      entityTable: "opportunities",
      entityId: opportunityId,
      revert: async () => {
        const current = await this.currentRisks(tenantContext, viewerEmail, opportunityId);
        await this.opportunities.update(tenantContext, viewerEmail, opportunityId, {
          risks: current.filter((item) => item !== risk),
        });
      },
    };
  }
}
