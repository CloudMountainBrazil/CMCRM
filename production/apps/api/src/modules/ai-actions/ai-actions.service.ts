import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { sql, type ExpressionBuilder, type Kysely, type Transaction } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { DedupService } from "../dedup/dedup.service.js";
import { PeopleService } from "../people/people.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import {
  resolveOpportunityScopeCondition,
  resolveOpportunityViewer,
} from "../permissions/opportunity-scope.js";
import { resolveCompanyReadCondition, resolveOwnerRowCondition } from "../permissions/row-scope.js";

/**
 * Fase 7 do doc 14 — mecanismo real de "desfazer ação de IA" (`ai_action_undo_log`, migration
 * 0057). A fundação (gravar a entrada, um `undo_payload` mínimo por `action_type`) já existia
 * desde a leva anterior (`AiRunsService.recordUndoLog`, chamada em todos os executores de
 * `ai-approval-decision.listener.ts` + `TasksService.create`) — este módulo é quem
 * EFETIVAMENTE reverte.
 *
 * Regra objetiva de "ninguém mexeu depois" para `tasks`/`people` (a única forma honesta de não
 * apagar dado que um humano já tocou, já que `undo_payload` só guarda ids, nunca o estado
 * anterior completo — decisão registrada na migration 0057): comparamos `created_at` com
 * `updated_at` da própria linha. As duas colunas nascem do MESMO `now()` de transação na
 * criação (mesmo INSERT, mesmo statement) — ficam idênticas até a primeira UPDATE real (o
 * trigger `set_updated_at()` só dispara em UPDATE, nunca em INSERT). A tolerância abaixo NÃO
 * é para "achar perto o bastante" — é só a folga contra jitter de resolução de relógio sob
 * pipelining pesado (medido em teste: rajadas de INSERT+UPDATE nos mesmos poucos ms podem
 * colidir no mesmo tick do relógio do Postgres); nenhuma edição humana real acontece dentro
 * de ~1s da criação (round-trip de rede + render de UI + clique já excede isso de sobra), então
 * qualquer diferença REAL acima da tolerância continua sendo sinal inequívoco de edição humana
 * (conclusão de tarefa, troca de responsável, edição de contato etc.).
 */
const UNTOUCHED_TOLERANCE_MS = 1_000;

export interface UndoableFilter {
  entityTable?: string;
  entityId?: string;
}

const UNDO_LOG_COLUMNS = [
  "ai_action_undo_log.id",
  "ai_action_undo_log.ai_run_id as aiRunId",
  "ai_action_undo_log.approval_id as approvalId",
  "ai_action_undo_log.action_type as actionType",
  "ai_action_undo_log.entity_table as entityTable",
  "ai_action_undo_log.entity_id as entityId",
  "ai_action_undo_log.undo_payload as undoPayload",
  "ai_action_undo_log.performed_by_user_id as performedByUserId",
  "performer.name as performedByUserName",
  "ai_action_undo_log.undone_at as undoneAt",
  "ai_action_undo_log.undone_by_user_id as undoneByUserId",
  "ai_action_undo_log.created_at as createdAt",
] as const;

function isUntouched(createdAt: Date, updatedAt: Date): boolean {
  return Math.abs(updatedAt.getTime() - createdAt.getTime()) <= UNTOUCHED_TOLERANCE_MS;
}

@Injectable()
export class AiActionsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(DedupService) private readonly dedup: DedupService,
  ) {}

  /**
   * `GET /ai-actions/undoable` — entradas ainda não desfeitas (`undone_at is null`), mais
   * recentes primeiro. Sem filtro: lista geral ("Ações da IA recentes"). Com `entityTable`/
   * `entityId`: para uma tela específica (tarefa/contato/objeção) mostrar o botão "Desfazer"
   * só quando existir de fato uma entrada real reversível para aquele registro.
   *
   * Recorte por carteira: ver `resolveVisibility` — cada entrada segue a regra da lista do
   * registro que ela altera.
   */
  async listUndoable(
    tenantContext: TenantContext,
    viewerEmail: string,
    filter: UndoableFilter = {},
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("ai_action_undo_log")
        .leftJoin("users as performer", "performer.id", "ai_action_undo_log.performed_by_user_id")
        .select(UNDO_LOG_COLUMNS)
        .where("ai_action_undo_log.undone_at", "is", null);
      if (filter.entityTable)
        builder = builder.where("ai_action_undo_log.entity_table", "=", filter.entityTable);
      if (filter.entityId)
        builder = builder.where("ai_action_undo_log.entity_id", "=", filter.entityId);

      const visible = await this.resolveVisibility(trx, viewerEmail, "read");
      // No SQL (e não depois do `limit`): a página de 100 é só do que o viewer pode ver.
      if (visible) builder = builder.where(visible);

      return builder.orderBy("ai_action_undo_log.created_at", "desc").limit(100).execute();
    });
  }

  /**
   * Recorte das entradas de desfazer (dado de cliente, QUALITY 25/12: vendedor via ações e o
   * motivo do risco de negócios alheios). `null` = vê a organização, sem filtro. Para os demais,
   * cada `entity_table` segue a MESMA regra do módulo dono; tabela fora desta lista (inclusive
   * `entity_merges` e qualquer tipo novo) não aparece — fail-closed.
   *
   * `write` (desfazer) só difere em objeção: a lista lê conta própria OU sem dono, a gravação só
   * a própria (mesma diferença de `AccountObjectionsService`).
   *
   * Lead: a regra é privada em `LeadsService`; o acesso por colchete a reusa sem copiar.
   */
  private async resolveVisibility(
    trx: Transaction<Database>,
    viewerEmail: string,
    mode: "read" | "write",
  ) {
    const viewer = await resolveOpportunityViewer(trx, viewerEmail);
    const opportunityScope = await resolveOpportunityScopeCondition(trx, viewer);
    // Mesmo critério de `OpportunitiesService.viewerHasScopeRestriction`, nunca nome de perfil.
    if (!opportunityScope) return null;
    const taskScope = await this.tasks.resolveTaskScopeCondition(trx, viewerEmail);
    // Quem tem recorte só vê pessoa e objeção do que é dele (ou da equipe que gere): as regras
    // de `row-scope` sozinhas deixam pré-vendas e gestor verem as de todos.
    const mine = (column: string) =>
      sql<boolean>`(${sql.ref(column)} = ${viewer.userId} or ${sql.ref(column)} in (select id from users where team_id in (select id from teams where manager_user_id = ${viewer.userId})))`;
    const leadScope = await this.leads["resolveScopeCondition"](
      trx,
      await this.leads["resolveViewer"](trx, viewerEmail),
    );
    const companyScope =
      mode === "read"
        ? await resolveCompanyReadCondition(trx, viewerEmail)
        : await resolveOwnerRowCondition(trx, viewerEmail, "companies");

    // "Ter aprovado" só abre alcance para quem HOJE é gestor comercial ou pré-vendas; os demais
    // com recorte (Executivo, Visualizador, perfil próprio, sem perfil) valem como quem não
    // aprovou. A ação carrega telefones e cargo anteriores, e o desfazer grava no contato.
    const approvalCounts =
      viewer.profileSlug === "gestor-comercial" || viewer.profileSlug === "pre-vendas";
    const approvedByViewer = approvalCounts
      ? sql<boolean>`ai_action_undo_log.performed_by_user_id = ${viewer.userId}`
      : sql<boolean>`false`;

    return (eb: ExpressionBuilder<Database, "ai_action_undo_log">) => {
      const id = "ai_action_undo_log.entity_id";
      const is = (table: string) => eb("ai_action_undo_log.entity_table", "=", table);

      let opportunity = eb
        .selectFrom("opportunities")
        .select("opportunities.id")
        .whereRef("opportunities.id", "=", id);
      if (opportunityScope) opportunity = opportunity.where(opportunityScope);
      let lead = eb.selectFrom("leads").select("leads.id").whereRef("leads.id", "=", id);
      if (leadScope) lead = lead.where(leadScope);
      // O contato precisa existir: apagado, a ação some para quem tem recorte.
      const person = eb
        .selectFrom("people")
        .select("people.id")
        .whereRef("people.id", "=", id)
        .where((where) =>
          approvalCounts
            ? where.or([approvedByViewer, mine("people.owner_user_id")])
            : where("people.owner_user_id", "=", viewer.userId),
        );
      let objection = eb
        .selectFrom("account_objections")
        .select("account_objections.id")
        .whereRef("account_objections.id", "=", id)
        // Conta dele, objeção de um negócio que ele vê, ou aprovada (gestor e pré-vendas).
        .where((where) =>
          where.or([
            approvedByViewer,
            where(
              "account_objections.company_id",
              "in",
              where
                .selectFrom("companies")
                .select("companies.id")
                .where(mine("companies.owner_user_id")),
            ),
            where(
              "account_objections.opportunity_id",
              "in",
              where.selectFrom("opportunities").select("opportunities.id").where(opportunityScope),
            ),
          ]),
        );
      if (companyScope) {
        objection = objection.where(
          "account_objections.company_id",
          "in",
          eb.selectFrom("companies").select("companies.id").where(companyScope),
        );
      }

      return eb.or([
        eb.and([
          is("tasks"),
          eb.exists(
            eb
              .selectFrom("tasks")
              .select("tasks.id")
              .whereRef("tasks.id", "=", id)
              .$if(taskScope !== null, (qb) => qb.where(taskScope!)),
          ),
        ]),
        eb.and([is("opportunities"), eb.exists(opportunity)]),
        eb.and([is("leads"), eb.exists(lead)]),
        eb.and([is("people"), eb.exists(person)]),
        eb.and([is("account_objections"), eb.exists(objection)]),
      ]);
    };
  }

  /**
   * `POST /ai-actions/:id/undo` — busca a entrada (escopo = organização do viewer via RLS),
   * valida idempotência (`undone_at is null`) e despacha para o reversor real de acordo com
   * `entity_table`/formato de `undo_payload` (o mesmo `entity_table` pode carregar dois
   * formatos diferentes — ex. `opportunities` serve tanto mudança de etapa quanto risco
   * marcado — por isso a distinção real é pela CHAVE presente no payload, não só a tabela).
   */
  async undo(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    actorUserId: string | null,
  ) {
    const entry = await withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("ai_action_undo_log")
        .select([
          "id",
          "action_type as actionType",
          "entity_table as entityTable",
          "entity_id as entityId",
          "undo_payload as undoPayload",
          "undone_at as undoneAt",
          "created_at as createdAt",
        ])
        .where("id", "=", id);
      // Fora do recorte = a mesma resposta de id inexistente, antes até do 409 de "já desfeita".
      const visible = await this.resolveVisibility(trx, viewerEmail, "write");
      if (visible) builder = builder.where(visible);
      return builder.executeTakeFirst();
    });
    if (!entry) throw new NotFoundException("entrada de desfazer não encontrada");
    if (entry.undoneAt)
      throw new ConflictException("esta ação de IA já foi desfeita anteriormente");

    const payload = (
      typeof entry.undoPayload === "string" ? JSON.parse(entry.undoPayload) : entry.undoPayload
    ) as Record<string, unknown>;

    switch (entry.entityTable) {
      case "tasks":
        await this.undoTaskOrPersonDelete(
          tenantContext,
          viewerEmail,
          "tasks",
          String(payload.taskId ?? entry.entityId),
        );
        break;
      case "people":
        if (typeof payload.field === "string") {
          // `draft_communication_reply.contactUpdate` — MERGE de campo (telefone/cargo) sobre
          // um contato que JÁ existia. Até a Fase 1 do doc 20 este ramo recusava, porque o
          // valor anterior nunca era capturado; hoje ele é (ver
          // `PeopleService.applyApprovedContactField`), e a reversão é o estado real de antes:
          // o array de telefones inteiro (merge não é substituição) ou o cargo anterior, que
          // pode ser `null`.
          //
          // Entradas gravadas ANTES daquela fase não têm o valor anterior no payload e
          // continuam recusando — o mesmo 409 honesto de sempre, agora restrito a quem de fato
          // não tem para onde voltar, em vez de a todo mundo.
          await this.undoContactFieldMerge(tenantContext, {
            personId: String(payload.personId ?? entry.entityId),
            field: payload.field,
            payload,
            recordedAt: entry.createdAt,
          });
          break;
        }
        await this.undoTaskOrPersonDelete(
          tenantContext,
          viewerEmail,
          "people",
          String(payload.personId ?? entry.entityId),
        );
        break;
      case "entity_merges":
        // Fase 3 do doc 20 — o desfazer do merge é do módulo dono (`DedupService`), que sabe
        // recriar o perdedor com o mesmo id e reverter exatamente as FKs daquele merge. Nunca
        // reimplementado aqui: seria a mesma duplicação de executor que a Fase 1 eliminou.
        await this.dedup.undo(
          tenantContext,
          viewerEmail,
          String(payload.mergeId ?? entry.entityId),
        );
        break;
      case "account_objections":
        await this.undoObjectionDelete(
          tenantContext,
          String(payload.objectionId ?? entry.entityId),
        );
        break;
      case "opportunities":
        if (typeof payload.fromStageId === "string" && typeof payload.toStageId === "string") {
          await this.undoStageChange(tenantContext, viewerEmail, {
            opportunityId: String(payload.opportunityId ?? entry.entityId),
            fromStageId: payload.fromStageId,
            toStageId: payload.toStageId,
          });
        } else if (typeof payload.addedRisk === "string") {
          await this.undoRiskMark(tenantContext, viewerEmail, {
            opportunityId: String(payload.opportunityId ?? entry.entityId),
            addedRisk: payload.addedRisk,
          });
        } else {
          throw new ConflictException(
            "entrada de desfazer de oportunidade com formato desconhecido — nada a reverter",
          );
        }
        break;
      case "leads":
        await this.undoLeadFieldChange(tenantContext, viewerEmail, {
          leadId: String(payload.leadId ?? entry.entityId),
          field: typeof payload.field === "string" ? payload.field : "",
          previousValue: payload.previousValue,
        });
        break;
      default:
        throw new ConflictException(
          `tipo de entidade '${entry.entityTable}' sem suporte a desfazer automático`,
        );
    }

    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .updateTable("ai_action_undo_log")
        .set({ undone_at: new Date().toISOString(), undone_by_user_id: actorUserId })
        .where("id", "=", id)
        .where("undone_at", "is", null)
        .returning([
          "id",
          "action_type as actionType",
          "entity_table as entityTable",
          "entity_id as entityId",
          "undone_at as undoneAt",
          "undone_by_user_id as undoneByUserId",
        ])
        .executeTakeFirstOrThrow(),
    );
  }

  /**
   * `tasks`/`people` (contato CRIADO pela IA — não o merge de campo, tratado à parte acima):
   * mesmo raciocínio de cautela para as duas tabelas — busca a linha, confere que ninguém
   * mexeu (`isUntouched`) e só então apaga. Tudo dentro da MESMA transação (não há passo
   * intermediário onde outra requisição poderia mexer entre a checagem e o apagar). `.forUpdate()`
   * na leitura de checagem (achado Baixo/TOCTOU da revisão de segurança da Fase 7): sem lock,
   * duas requisições concorrentes de undo da MESMA linha poderiam ambas passar por
   * `isUntouched` antes de qualquer uma apagar de fato — janela teórica, mas a trava é barata e
   * fecha por completo (mesma correção aplicada em `undoObjectionDelete` abaixo).
   *
   * `tasks`: achado ALTO da revisão de segurança da Fase 7, corrigido aqui — este caminho fazia
   * SELECT/DELETE direto na tabela sem reaplicar o recorte de `TasksService` (o mesmo recorte
   * que `opportunities`/`leads` já recebem, por delegarem para `OpportunitiesService`/
   * `LeadsService`). Um viewer `pre-vendas` conseguia desfazer (= apagar) uma tarefa de outro
   * responsável fora do seu escopo, bastando chamar `POST /ai-actions/:id/undo` com o id da
   * entrada de undo (visível hoje via `listUndoable`, cujo próprio achado foi corrigido acima).
   * A mensagem de erro para "fora do escopo" é IDÊNTICA à de "id não existe" — não é oráculo de
   * existência (mesmo padrão de `TasksService.findById`/`entity-merges`/
   * `CompaniesService.assertEconomicGroupInTenant`).
   *
   * `people`: org-wide por design — `PeopleService.findById` não recebe `viewerEmail` nem aplica
   * recorte de perfil (confirmado ao investigar este achado); sem filtro adicional aqui.
   */
  private async undoTaskOrPersonDelete(
    tenantContext: TenantContext,
    viewerEmail: string,
    table: "tasks" | "people",
    id: string,
  ): Promise<void> {
    const label = table === "tasks" ? "tarefa" : "contato";
    const genderA = table === "tasks" ? "a" : "o";
    await withTenant(this.db, tenantContext, async (trx) => {
      let row: { id: string; createdAt: Date; updatedAt: Date } | undefined;
      if (table === "tasks") {
        const scopeCondition = await this.tasks.resolveTaskScopeCondition(trx, viewerEmail);
        let builder = trx
          .selectFrom("tasks")
          .select(["id", "created_at as createdAt", "updated_at as updatedAt"])
          .where("id", "=", id)
          .forUpdate();
        if (scopeCondition) builder = builder.where(scopeCondition);
        row = await builder.executeTakeFirst();
      } else {
        row = await trx
          .selectFrom("people")
          .select(["id", "created_at as createdAt", "updated_at as updatedAt"])
          .where("id", "=", id)
          .forUpdate()
          .executeTakeFirst();
      }
      if (!row) {
        throw new ConflictException(`${label} já não existe — nada a desfazer`);
      }
      if (!isUntouched(row.createdAt, row.updatedAt)) {
        throw new ConflictException(
          `est${genderA} ${label} foi alterad${genderA} depois de criad${genderA}, não é possível desfazer automaticamente`,
        );
      }
      await trx.deleteFrom(table).where("id", "=", id).execute();
    });
  }

  /** `account_objections`: mais simples — só o `status` (baixo risco de outros terem construído em cima). */
  private async undoObjectionDelete(tenantContext: TenantContext, id: string): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("account_objections")
        .select(["id", "status"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new ConflictException("objeção já não existe — nada a desfazer");
      if (row.status !== "aberta") {
        throw new ConflictException(
          "esta objeção já foi marcada como resolvida/descartada por um humano, não é possível desfazer automaticamente",
        );
      }
      await trx.deleteFrom("account_objections").where("id", "=", id).execute();
    });
  }

  /** Mudança de etapa: só reverte se a oportunidade ainda estiver EXATAMENTE em `toStageId`. */
  private async undoStageChange(
    tenantContext: TenantContext,
    viewerEmail: string,
    params: { opportunityId: string; fromStageId: string; toStageId: string },
  ): Promise<void> {
    const opportunity = await this.opportunities.findById(
      tenantContext,
      viewerEmail,
      params.opportunityId,
    );
    if ((opportunity as { stageId: string | null }).stageId !== params.toStageId) {
      throw new ConflictException(
        "esta oportunidade já foi movida para outra etapa por um humano, não é possível desfazer automaticamente",
      );
    }
    try {
      await this.opportunities.moveStage(tenantContext, viewerEmail, params.opportunityId, {
        stageId: params.fromStageId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ConflictException(`não foi possível reverter a etapa automaticamente: ${message}`);
    }
  }

  /** Risco marcado: só remove se o risco ainda estiver presente no array (ninguém removeu antes). */
  private async undoRiskMark(
    tenantContext: TenantContext,
    viewerEmail: string,
    params: { opportunityId: string; addedRisk: string },
  ): Promise<void> {
    const opportunity = await this.opportunities.findById(
      tenantContext,
      viewerEmail,
      params.opportunityId,
    );
    const risks = Array.isArray((opportunity as { risks: unknown }).risks)
      ? ((opportunity as { risks: string[] }).risks as string[])
      : [];
    if (!risks.includes(params.addedRisk)) {
      throw new ConflictException(
        "este risco já não consta na oportunidade (pode já ter sido removido/alterado por um humano), não é possível desfazer automaticamente",
      );
    }
    await this.opportunities.update(tenantContext, viewerEmail, params.opportunityId, {
      risks: risks.filter((r) => r !== params.addedRisk),
    });
  }

  /**
   * Fase 1 do doc 20, entregável 3(a) — reversão do merge de campo de contato.
   *
   * Três formas de `undo_payload` chegam aqui, e as três são tratadas pelo que REALMENTE
   * aconteceu, nunca por suposição:
   * - `previousPhones` presente: o telefone foi mesclado num contato existente — restaura o
   *   array inteiro como estava (merge com dedup não tem "o telefone anterior");
   * - `previousTitle` presente (inclusive `null`): o cargo foi substituído — restaura o
   *   anterior, e `null` é uma limpeza legítima, não um caso a recusar;
   * - nenhum dos dois: a entrada é anterior a esta fase e não guarda o estado de antes — recusa
   *   com 409, o mesmo comportamento honesto que valia para todas elas até aqui.
   */
  private async undoContactFieldMerge(
    tenantContext: TenantContext,
    params: {
      personId: string;
      field: string;
      payload: Record<string, unknown>;
      recordedAt: Date;
    },
  ): Promise<void> {
    if (params.field !== "phone" && params.field !== "title") {
      throw new ConflictException(
        `campo de contato '${params.field}' sem suporte a desfazer automático`,
      );
    }
    const hasPhones = Array.isArray(params.payload.previousPhones);
    const hasTitle = "previousTitle" in params.payload;
    if ((params.field === "phone" && !hasPhones) || (params.field === "title" && !hasTitle)) {
      throw new ConflictException(
        "esta atualização de contato foi registrada antes de o valor anterior passar a ser guardado — desfazer automático não está disponível para ela; edite o contato manualmente se necessário",
      );
    }
    await this.people.restoreContactField(tenantContext, params.personId, {
      field: params.field,
      previousPhones: hasPhones ? (params.payload.previousPhones as string[]) : null,
      previousTitle:
        typeof params.payload.previousTitle === "string" ? params.payload.previousTitle : null,
      appliedValue:
        typeof params.payload.appliedValue === "string" ? params.payload.appliedValue : null,
      recordedAt: params.recordedAt,
    });
  }

  /**
   * `update_lead_field`: reverte para `previousValue` salvo no próprio `undo_payload`.
   *
   * **Fase 1 do doc 20, entregável 3(b)** — este ramo recusava 39 de 39 entradas reais do banco
   * de desenvolvimento (achado A09 do §5.0): o caso de uso real do agente Qualidade do CRM é
   * PREENCHER um `contact_name` que estava vazio, e `UpdateLeadDto` não tinha como expressar
   * "volte ao vazio", então recusar era mais honesto do que inventar um valor. O que mudou não
   * foi a régua: foi o contrato. `UpdateLeadDto.contactName` aceita `null` como limpeza
   * explícita, e voltar ao vazio virou uma reversão de verdade — o `actionType` de maior taxa
   * de aceite do inventário deixou de ser o que não se desfaz.
   *
   * Uma limitação honesta permanece, e continua declarada: não há checagem de "ninguém mexeu
   * depois". O `undo_payload` guarda o valor ANTERIOR, não o que a IA gravou, então não há como
   * distinguir "ainda é o valor da IA" de "um humano já digitou outra coisa" sem esse dado —
   * e inventar a distinção seria pior do que declarar que ela não existe.
   */
  private async undoLeadFieldChange(
    tenantContext: TenantContext,
    viewerEmail: string,
    params: { leadId: string; field: string; previousValue: unknown },
  ): Promise<void> {
    if (params.field !== "contact_name") {
      throw new ConflictException(
        `campo '${params.field || "desconhecido"}' sem suporte a desfazer automático`,
      );
    }
    if (params.previousValue !== null && typeof params.previousValue !== "string") {
      throw new ConflictException(
        "entrada de desfazer de lead com valor anterior em formato desconhecido — nada a reverter",
      );
    }
    // String vazia e `null` são o MESMO estado real neste campo (o lead não tinha contato
    // nomeado), e os dois voltam por `null` — a coluna é nullable, e gravar "" seria inventar
    // um terceiro estado que o produto não usa.
    const previousValue =
      typeof params.previousValue === "string" && params.previousValue.length > 0
        ? params.previousValue
        : null;
    const lead = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("leads")
        .select("anonymized_at")
        .where("id", "=", params.leadId)
        .executeTakeFirst(),
    );
    if (lead?.anonymized_at) {
      throw new ConflictException("este lead foi anonimizado; não há o que devolver");
    }
    await this.leads.update(tenantContext, viewerEmail, params.leadId, {
      contactName: previousValue,
    });
  }
}
