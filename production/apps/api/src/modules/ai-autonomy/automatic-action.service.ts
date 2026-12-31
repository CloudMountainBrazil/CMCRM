import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { whereOpportunityNotDeleted, withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import {
  AiActionExecutorService,
  type AiActionExecutionContext,
  type AiAppliedEffect,
} from "../ai-action-execution/ai-action-executor.service.js";
import { AiAutonomyService } from "./ai-autonomy.service.js";
import { getActionTypeAudit, isEligibleForPromotion } from "./autonomy-catalog.js";
import type { ExecuteAutomaticActionDto } from "./dto/execute-automatic-action.dto.js";
import { getEffectiveBlockMode } from "../platform-operations/license-block-mode.js";

/**
 * Fase 0 do doc 20, entregável 4 — **o contrato de ação automática**.
 *
 * Uma ação que a IA executa sem passar por aprovação humana não é um atalho: é uma promessa de
 * que o humano continua no controle DEPOIS do fato. Este serviço é o único caminho por onde
 * uma ação sem aprovação pode acontecer, e ele existe para tornar essa promessa verificável em
 * vez de aspiracional. Quatro exigências, todas checadas em runtime, nenhuma opcional:
 *
 * 1. **Origem, agente e execução gravados** — `ai_runs` (agente + trace) e o `ai_run_id` real
 *    viajam com a ação até a entrada de desfazer.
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
 * --- Fase 1 do doc 20 -----------------------------------------------------------------------
 * Três coisas mudaram, e cada uma tinha ficado registrada na Fase 0 como trabalho desta:
 *
 * 1. **O efeito real deixou de ser reimplementado aqui.** A Fase 0 tinha executores próprios de
 *    `create_task` e `mark_opportunity_at_risk`, e parou nesses dois porque os outros exigiriam
 *    duplicar o listener. Agora os dois caminhos chamam `AiActionExecutorService`, e os quatro
 *    `actionType` elegíveis executam pelo MESMO código — incluindo o lote
 *    (`create_meeting_action_items`) e o composto (`sync_meeting_to_crm`).
 * 2. **A confirmação do desfazer passou a ser por EFEITO, não uma só.** Com lote e composto, uma
 *    execução produz N efeitos reais, cada um com sua entrada. Confirmar uma e presumir as
 *    outras reproduziria exatamente o estado que a exigência 2 existe para impedir — só que em
 *    parte do pacote, que é pior de perceber. Cada efeito é conferido, e só os que ficaram sem
 *    rede são revertidos: `sync_meeting_to_crm` tolera falha parcial por design, e "desfazer o
 *    pacote inteiro porque uma sub-ação ficou sem entrada" seria destruir trabalho válido.
 * 3. **O gatilho real existe.** O worker chama este serviço pelo endpoint interno, trazendo o
 *    `ai_run` que ele já criou — e nesse caso quem finaliza a execução é o worker, porque é ele
 *    que conhece tokens, provedor, modelo e custo reais. A API não os inventa.
 */

/**
 * Os `actionType` que o caminho automático sabe executar. Desde a Fase 1 do doc 20 a lista é
 * exatamente a dos elegíveis do catálogo — não há mais um subconjunto menor por limitação de
 * implementação. Continua sendo uma lista explícita, e não `ELIGIBLE_ACTION_TYPES` lido direto,
 * porque "o desfazer reverte" e "o caminho automático sabe executar" são afirmações diferentes:
 * a primeira é sobre o produto, a segunda é sobre este arquivo, e o dia em que um `actionType`
 * novo aparecer no catálogo esta lista precisa ser uma decisão, nunca uma consequência
 * silenciosa.
 */
const SUPPORTED_ACTION_TYPES = new Set([
  "create_task",
  "mark_opportunity_at_risk",
  "create_meeting_action_items",
  "update_lead_field",
  "merge_duplicate_company",
]);

export interface AutomaticActionResult {
  actionType: string;
  agentKey: string;
  aiRunId: string;
  /** O primeiro efeito real — mantido para o formato de resposta que a Fase 0 estabeleceu. */
  entityTable: string;
  entityId: string;
  undoLogId: string;
  /** Fase 1: todos os efeitos reais, com a entrada de desfazer confirmada de cada um. */
  effects: Array<{ entityTable: string; entityId: string; undoLogId: string }>;
  output: Record<string, unknown>;
}

/** Entrada do gatilho do worker — o que ele sabe e a API não tem como descobrir sozinha. */
export interface AutomaticExecutionRequest {
  actionType: string;
  agentKey: string;
  actionArgs: Record<string, unknown>;
  targetType?: string | null;
  targetId?: string | null;
  /**
   * A execução de IA que o worker já criou, com o agente e o trace reais. Quando presente, este
   * serviço USA aquele `ai_run` em vez de abrir um segundo, e NÃO o finaliza: quem grava
   * tokens/provedor/custo é o worker.
   */
  aiRunId?: string | null;
  communicationId?: string | null;
}

@Injectable()
export class AiAutomaticActionService {
  private readonly logger = new Logger(AiAutomaticActionService.name);

  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AiAutonomyService) private readonly autonomy: AiAutonomyService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(AiActionExecutorService) private readonly executor: AiActionExecutorService,
  ) {}

  /**
   * Exigência 3 e 4 do contrato, avaliadas antes de qualquer efeito real. Separado da execução
   * porque o worker precisa da MESMA resposta antes de decidir se cria a aprovação ou se
   * executa direto — e a resposta precisa ser a mesma nos dois pontos, sob pena de o produto
   * ter duas noções diferentes de "isto é automático".
   *
   * Item A do QA de 08/11/2026 (lacuna registrada no fechamento de INT-022/INT-023,
   * `docs/08-PENDENCIAS.md`): `LicenseEnforcementGuard` isenta `/api/ai*` da negação de escrita
   * em `read_only` (D-PROXY-IA-SUSPENSA: "a IA continua") — isso inclui `POST
   * /ai/agents/:agentKey/run`, que não tem como saber, pelo PATH, que vai terminar resolvendo
   * para "automático" aqui dentro. D-PROXY-IA-SUSPENSA manda a execução automática seguir a
   * regra geral de escrita; a checagem fica AQUI, no único ponto que o worker E a tela
   * consultam, para não depender de o guard (ou uma rota nova) lembrar de replicar a exceção —
   * em `read_only`/`full_lockout` o modo cai para `aprovacao` (sugestão, sem efeito de
   * escrita), qualquer que seja a promoção (D03) da organização.
   */
  async resolveExecutionMode(
    tenantContext: TenantContext,
    actionType: string,
  ): Promise<"aprovacao" | "automatico"> {
    const blockMode = await getEffectiveBlockMode(this.db).catch(() => null);
    if (blockMode === "read_only" || blockMode === "full_lockout") return "aprovacao";

    const entry = getActionTypeAudit(actionType);
    if (!entry || entry.blockedByD02 || !isEligibleForPromotion(entry)) return "aprovacao";
    if (!SUPPORTED_ACTION_TYPES.has(actionType)) return "aprovacao";
    const automatic = await this.autonomy.listAutomaticActionTypes(tenantContext);
    return automatic.has(actionType) ? "automatico" : "aprovacao";
  }

  /** Caminho do endpoint humano (admin da organização), preservado da Fase 0. */
  async execute(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: ExecuteAutomaticActionDto,
  ): Promise<AutomaticActionResult> {
    return this.run(tenantContext, viewerEmail, {
      actionType: dto.actionType,
      agentKey: dto.agentKey,
      actionArgs: dto.actionArgs,
      targetType: dto.targetType ?? null,
      targetId: dto.targetId ?? null,
    });
  }

  /**
   * Fase 1 do doc 20, entregável 1 — o caminho do worker. Resolve sozinho o ator real, porque
   * não há sessão humana nenhuma por trás: ver `resolveAutomaticActorEmail`.
   */
  async executeForWorker(
    organizationId: string,
    request: AutomaticExecutionRequest,
  ): Promise<AutomaticActionResult> {
    const tenantContext: TenantContext = { organizationId };
    const viewerEmail = await this.resolveAutomaticActorEmail(tenantContext, request);
    return this.run(tenantContext, viewerEmail, request);
  }

  /**
   * As exigências 3 e 4 do contrato, mais as duas checagens de coerência que impedem uma ação
   * de ser executada por um agente que não a propõe. Extraído de `run` porque o método
   * orquestrador passou do limite de complexidade cognitiva do linter ao ganhar os caminhos de
   * lote e composto — decompor, nunca silenciar.
   *
   * Nenhuma destas checagens é redundante com a tela: `resolveExecutionMode` é reavaliado aqui,
   * no instante da execução, porque entre a leitura da tela e a chamada real o dono pode ter
   * revogado a promoção.
   */
  private async assertExecutable(
    tenantContext: TenantContext,
    request: AutomaticExecutionRequest,
  ): Promise<void> {
    const entry = getActionTypeAudit(request.actionType);
    if (!entry) throw new BadRequestException("tipo de ação desconhecido");
    if (entry.blockedByD02) {
      throw new ForbiddenException(
        "este tipo de ação está permanentemente fora da execução automática pela decisão D02 — a IA nunca fala com o cliente sem revisão humana",
      );
    }
    if (entry.manualReason) {
      throw new ForbiddenException(
        `este tipo de ação sempre precisa de aprovação de uma pessoa: ${entry.manualReason}`,
      );
    }
    if (!isEligibleForPromotion(entry)) {
      throw new ForbiddenException(
        `o desfazer deste tipo de ação não reverte de fato (D05): ${entry.undoReason}`,
      );
    }
    if (!SUPPORTED_ACTION_TYPES.has(request.actionType)) {
      throw new BadRequestException(
        "este tipo de ação ainda não tem executor automático (doc 20, Fase 1)",
      );
    }
    if (!(entry.agentKeys as string[]).includes(request.agentKey)) {
      throw new BadRequestException(
        `o agente "${request.agentKey}" não propõe ações do tipo "${request.actionType}"`,
      );
    }
    if ((await this.resolveExecutionMode(tenantContext, request.actionType)) !== "automatico") {
      throw new ForbiddenException(
        "este tipo de ação não foi promovido para automático nesta organização — a promoção é decidida pelo dono (D03)",
      );
    }
  }

  private async run(
    tenantContext: TenantContext,
    viewerEmail: string,
    request: AutomaticExecutionRequest,
  ): Promise<AutomaticActionResult> {
    await this.assertExecutable(tenantContext, request);

    // Exigência 1: a execução real da IA existe e é ela que carrega origem, agente e trace.
    // Quando o worker já a criou, é ELA que vale — abrir uma segunda execução para a mesma
    // proposta partiria em duas o que aconteceu uma vez, e a metade da API não teria nem custo
    // nem tokens nem provedor, que só o worker conhece.
    const ownsRun = !request.aiRunId;
    const aiRunId = request.aiRunId ?? (await this.createOwnRun(tenantContext, request)).id;

    const ctx: AiActionExecutionContext = {
      tenantContext,
      viewerEmail,
      // `approvalId: null` não é omissão: é o registro de que NÃO houve aprovação — que é
      // precisamente o que distingue este caminho do outro.
      approvalId: null,
      relatedLeadId: request.targetType === "lead" ? (request.targetId ?? null) : null,
      relatedOpportunityId:
        request.targetType === "opportunity" ? (request.targetId ?? null) : null,
      relatedCompanyId: request.targetType === "company" ? (request.targetId ?? null) : null,
      // Ninguém clicou: é essa ausência de ator humano que torna a entrada de desfazer
      // obrigatória mais abaixo, e não opcional.
      performedByUserId: null,
      communicationId: request.communicationId ?? null,
    };

    let result;
    try {
      result = await this.executor.execute(ctx, aiRunId, request.actionType, request.actionArgs);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (ownsRun) {
        await this.aiRuns.complete(tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: message,
        });
      }
      throw err;
    }

    if (result.status !== "executado") {
      if (ownsRun) {
        await this.aiRuns.complete(tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage: result.errorMessage ?? "",
        });
      }
      throw new BadRequestException(
        result.errorMessage ?? "a ação automática não produziu nenhum efeito real",
      );
    }

    const confirmed = await this.confirmUndoCoverage(tenantContext, aiRunId, result.effects);
    const [primary] = confirmed;

    if (!primary) {
      // Nada sobreviveu com rede de segurança: o que aconteceu já foi revertido acima, e a
      // execução falha alto — nunca deixar em pé um efeito automático irreversível.
      if (ownsRun) {
        await this.aiRuns.complete(tenantContext, aiRunId, {
          status: "falha_execucao",
          errorMessage:
            "ação automática revertida: a entrada de desfazer não foi gravada, e o contrato de ação automática não permite efeito sem reversão disponível",
        });
      }
      throw new BadRequestException(
        "a ação automática foi revertida porque a entrada de desfazer não pôde ser gravada — nenhuma ação sem aprovação fica em pé sem poder ser desfeita",
      );
    }

    const output: Record<string, unknown> = {
      ...(result.output ?? {}),
      actionType: request.actionType,
      executionMode: "automatico",
      undoLogIds: confirmed.map((effect) => effect.undoLogId),
    };
    if (ownsRun) {
      await this.aiRuns.complete(tenantContext, aiRunId, { status: "executado", output });
    }

    return {
      actionType: request.actionType,
      agentKey: request.agentKey,
      aiRunId,
      entityTable: primary.entityTable,
      entityId: primary.entityId,
      undoLogId: primary.undoLogId,
      effects: confirmed,
      output,
    };
  }

  private async createOwnRun(
    tenantContext: TenantContext,
    request: AutomaticExecutionRequest,
  ): Promise<{ id: string }> {
    return this.aiRuns.create(tenantContext, {
      agentKey: request.agentKey,
      // `trigger_type` é o campo que diz de ONDE veio a execução — 'automatico' é o mesmo
      // valor que `AccountIntelligenceService` já usa para execução sem humano no gatilho, e é
      // o que separa esta linha das 'manual'/'teste-admin' de `AiAgentsService.run`.
      triggerType: "automatico",
      // `mode: 'real'` porque isto tem efeito real no CRM; um dry_run nunca chega aqui.
      mode: "real",
      targetType: request.targetType ?? null,
      targetId: request.targetId ?? null,
      createdByUserId: null,
    });
  }

  /**
   * Exigência 2 do contrato, aplicada a CADA efeito real: a entrada de desfazer é CONFIRMADA
   * relendo a tabela, nunca presumida a partir de "o método de gravação foi chamado" — ele
   * engole a própria exceção (achado A11 do §5.0).
   *
   * O que fica sem entrada é revertido, e só ele. Um `sync_meeting_to_crm` que criou três
   * tarefas e uma objeção, e perdeu a entrada de UMA delas, não vira motivo para apagar as
   * outras três: elas têm desfazer, estão cobertas pelo contrato, e destruí-las seria trocar um
   * problema real por um dano maior.
   */
  private async confirmUndoCoverage(
    tenantContext: TenantContext,
    aiRunId: string,
    effects: AiAppliedEffect[],
  ): Promise<Array<{ entityTable: string; entityId: string; undoLogId: string }>> {
    const confirmed: Array<{ entityTable: string; entityId: string; undoLogId: string }> = [];
    for (const effect of effects) {
      const entry = await withTenant(this.db, tenantContext, (trx) =>
        trx
          .selectFrom("ai_action_undo_log")
          .select(["id"])
          .where("ai_run_id", "=", aiRunId)
          .where("entity_table", "=", effect.entityTable)
          .where("entity_id", "=", effect.entityId)
          .where("undone_at", "is", null)
          .executeTakeFirst(),
      );
      if (entry) {
        confirmed.push({
          entityTable: effect.entityTable,
          entityId: effect.entityId,
          undoLogId: entry.id,
        });
        continue;
      }
      this.logger.error(
        `ação automática sem entrada de desfazer (aiRunId=${aiRunId}, ${effect.entityTable}/${effect.entityId}) — revertendo`,
      );
      try {
        await effect.revert();
      } catch (revertErr) {
        this.logger.error(
          `falha ao reverter ação automática sem desfazer (${effect.entityTable}/${effect.entityId}): ${revertErr instanceof Error ? revertErr.message : String(revertErr)}`,
        );
      }
    }
    return confirmed;
  }

  /**
   * Fase 1 do doc 20 — quem é o ator de uma ação que ninguém pediu.
   *
   * Os serviços do produto recebem `viewerEmail` e resolvem dele o recorte de perfil e o
   * `created_by_user_id` da linha criada. No caminho automático não existe sessão humana, e o
   * worker dispara com um e-mail sintético não resolvível (`SYSTEM_TRIGGER_EMAIL`) — que serve
   * para o runtime do agente, onde `actorId: null` é tratado, mas não serve aqui, onde a
   * criação de uma tarefa precisa de um `users.id` real.
   *
   * A escolha é o **dono real do registro alvo**, com o administrador ativo mais antigo da
   * organização como último recurso. Duas razões concretas, e uma consequência desejada:
   * - a tarefa nasce no lugar certo — aparece no Meu Dia de quem de fato trabalha aquele lead
   *   ou aquela oportunidade, que é o ponto inteiro de a IA tirar digitação de alguém;
   * - o recorte de perfil aplicado passa a ser o DAQUELA pessoa: a ação automática nunca
   *   consegue mais do que o responsável pelo registro conseguiria fazer à mão.
   *
   * O que isso NÃO é: uma afirmação de que a pessoa fez a ação. `origin: 'ia'`, `approval_id`
   * nulo e `performed_by_user_id` nulo na entrada de desfazer são o registro de que foi a IA e
   * de que ninguém aprovou — três campos que dizem a verdade sobre a autoria, ao lado de um
   * `created_by_user_id` que diz de quem é o trabalho.
   */
  private async resolveAutomaticActorEmail(
    tenantContext: TenantContext,
    request: AutomaticExecutionRequest,
  ): Promise<string> {
    const email = await withTenant(this.db, tenantContext, async (trx) => {
      const ownerId = await this.findTargetOwnerId(trx, request);
      if (ownerId) {
        const owner = await trx
          .selectFrom("users")
          .select(["email"])
          .where("id", "=", ownerId)
          .where("status", "=", "ativo")
          .executeTakeFirst();
        if (owner) return owner.email;
      }
      const admin = await trx
        .selectFrom("users")
        .select(["email"])
        .where("role", "=", "org_admin")
        .where("status", "=", "ativo")
        .orderBy("created_at", "asc")
        .limit(1)
        .executeTakeFirst();
      return admin?.email ?? null;
    });
    if (!email) {
      throw new BadRequestException(
        "nenhum usuário ativo para responder pela ação automática nesta organização",
      );
    }
    return email;
  }

  private async findTargetOwnerId(
    trx: Transaction<Database>,
    request: AutomaticExecutionRequest,
  ): Promise<string | null> {
    if (!request.targetId) return null;
    if (request.targetType === "lead") {
      const lead = await trx
        .selectFrom("leads")
        .select(["owner_user_id as ownerUserId"])
        .where("id", "=", request.targetId)
        .executeTakeFirst();
      return lead?.ownerUserId ?? null;
    }
    if (request.targetType === "opportunity") {
      const opportunity = await trx
        .selectFrom("opportunities")
        .select(["owner_user_id as ownerUserId"])
        .where("id", "=", request.targetId)
        .$call(whereOpportunityNotDeleted)
        .executeTakeFirst();
      return opportunity?.ownerUserId ?? null;
    }
    return null;
  }
}
