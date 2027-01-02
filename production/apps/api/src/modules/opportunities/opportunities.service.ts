import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import {
  closingDates,
  diaNoFuso,
  fusoDaOrganizacao,
  withTenant,
  type Database,
  type DealType,
  type TenantContext,
  passagemNaoRepetida,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { validarMotivoDaPerda } from "./loss-reason.js";
import { assertGanhoComPropostaAceita } from "../cmpex/cmpex-won-guard.js";
import { empresaAcompanhaDono } from "./company-follows-owner.js";
import { marcosDoNegocio } from "./opportunity-timeline.js";
import type { CreateOpportunityDto } from "./dto/create-opportunity.dto.js";
import type { MoveStageDto, SaleDateDto } from "./dto/move-stage.dto.js";
import { registrarDataDaVenda } from "./sale-date.js";
import type { UpdateOpportunityDto } from "./dto/update-opportunity.dto.js";
import { DEAL_TYPE_LABEL } from "../pipelines/dto/deal-types.js";
import { assertOwnerAssignable } from "../companies/owner-assignable.js";
import {
  perfilComercialPodeSerDono,
  perfilComercialPodeTrocarDono,
  perfilComercialUsaFilaDeDono,
} from "./perfis-que-atribuem.js";
import { PresalesService } from "../presales/presales.service.js";
import { ValueTrailService } from "../value-trail/value-trail.service.js";
import { assertValorLivre, VERSAO_QUE_TRAVA_O_VALOR_SQL } from "../value-trail/value-lock.js";
import { resolverPipelineEEtapa } from "./pipeline-routing.js";
import {
  enqueueAutomationRuns,
  enqueueFieldChangeRuns,
} from "../automations/automation-enqueue.js";
import {
  buildAutomationSnapshot,
  readNativeFields,
  diffNativeFields,
  isEntityArchivedForAutomation,
} from "../automations/automation-snapshot.js";
import {
  loadCustomFieldListColumns,
  setManyCustomFieldsOnCreate,
} from "../custom-fields/custom-field-write.js";
import { resolveCustomFieldListFilterIds } from "../custom-fields/custom-field-filter.js";
import {
  resolveOpportunityScopeCondition,
  resolveOpportunityViewer,
  type OpportunityViewerScope,
} from "../permissions/opportunity-scope.js";
import { ESTADO_DA_ULTIMA_PROPOSTA_DO_PRESALES_SQL } from "../proposals/presales-estado.js";
import { opportunityTextMatch, todasAsPalavras } from "./opportunity-text-search.js";
import { filtroDeVertical, resolverEscolha } from "../verticals/vertical-choice.js";

/**
 * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Campos nativos elegíveis a disparar
 * `mudanca_campo` — chave igual ao nome da COLUNA, mesma convenção de
 * `AUTOMATION_NATIVE_FIELDS` em `automation-snapshot.ts`. `status`/`stage_id` ficam
 * de fora de propósito: `update()` nunca os escreve (mover de etapa é só por `moveStage()`,
 * que dispara `mudanca_etapa`, trigger PRÓPRIO — não `mudanca_campo`).
 */
type ViewerScope = OpportunityViewerScope;

/**
 * Janela padrão de leitura do histórico de etapa (achado M4 da revisão de segurança da Fase 5).
 * 180 dias cobre com folga o ciclo de venda típico do produto e mantém a consulta limitada
 * mesmo numa organização com anos de operação.
 */
const STAGE_HISTORY_WINDOW_DAYS = 180;

const DETAIL_COLUMNS = [
  "opportunities.id",
  "opportunities.name",
  "opportunities.company_id as companyId",
  "companies.name as companyName",
  "opportunities.pipeline_id as pipelineId",
  "opportunities.stage_id as stageId",
  "stages.key as stageKey",
  "stages.name as stageName",
  "stages.type as stageType",
  "opportunities.owner_user_id as ownerUserId",
  "owner.name as ownerName",
  "opportunities.presales_user_id as presalesUserId",
  "presales.name as presalesUserName",
  "opportunities.origin",
  "opportunities.status",
  "opportunities.value",
  "opportunities.currency",
  // Preenchida = o valor vem da proposta liberada e não se edita.
  VERSAO_QUE_TRAVA_O_VALOR_SQL.as("valueProposalVersion"),
  "opportunities.expected_close_date as expectedCloseDate",
  "opportunities.probability",
  "opportunities.next_action as nextAction",
  "opportunities.next_action_date as nextActionDate",
  "opportunities.outcome_reason as outcomeReason",
  "opportunities.latest_proposal_summary as latestProposalSummary",
  // CRM-FINAL4: o estado vivo da proposta do Pre-Sales (o resumo gravado só conhece o envelope).
  ESTADO_DA_ULTIMA_PROPOSTA_DO_PRESALES_SQL.as("latestProposalPresalesEstado"),
  "opportunities.risks",
  "opportunities.last_contact_at as lastContactAt",
  "opportunities.created_at as createdAt",
  "opportunities.deal_type as dealType",
  "opportunities.updated_at as updatedAt",
  // 0174: catálogo por subconsulta, para nenhuma consulta que usa estas colunas precisar de join.
  "opportunities.vertical_id as verticalId",
  sql<string | null>`(select v.name from verticals v where v.id = opportunities.vertical_id)`.as(
    "verticalName",
  ),
  sql<
    boolean | null
  >`(select v.is_active from verticals v where v.id = opportunities.vertical_id)`.as(
    "verticalActive",
  ),
  "opportunities.subvertical_id as subverticalId",
  sql<
    string | null
  >`(select s.name from subverticals s where s.id = opportunities.subvertical_id)`.as(
    "subverticalName",
  ),
  sql<
    boolean | null
  >`(select s.is_active from subverticals s where s.id = opportunities.subvertical_id)`.as(
    "subverticalActive",
  ),
  // Texto livre antigo ("informada antes"), só leitura.
  "opportunities.vertical as verticalText",
  // Entra na conta do risco (tempo parado na etapa) — ver `risco.interceptor.ts`.
  sql<Date | null>`(select max(h.changed_at) from opportunity_stage_history h where h.opportunity_id = opportunities.id)`.as(
    "stageChangedAt",
  ),
  // Quando a venda ganha conta: a data efetiva confirmada do último ganho ou, sem ela, o registro.
  sql<Date | null>`(select coalesce(
      (select least((w.effective_date + time '12:00') at time zone 'UTC', now()) from opportunity_win_dates w where w.history_id = g.id order by w.recorded_at desc limit 1),
      g.changed_at)
    from opportunity_stage_history g
    join stages gs on gs.id = g.to_stage_id and gs.type = 'ganha'
    left join stages gf on gf.id = g.from_stage_id
    where opportunities.status = 'ganha' and g.opportunity_id = opportunities.id and gf.type is distinct from 'ganha'
    order by g.changed_at desc limit 1)`.as("saleClosedAt"),
] as const;

/**
 * Dona de `opportunities`/`opportunity_stage_history` (doc 10 §2 item 3). Nenhum outro
 * módulo consulta estas tabelas direto — `leads.converted_opportunity_id` é só uma FK,
 * `LeadsService.convert()` chama `OpportunitiesService.create()`, nunca insere em
 * `opportunities` por conta própria.
 */
@Injectable()
export class OpportunitiesService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(ValueTrailService) private readonly valueTrail: ValueTrailService,
    // F7 do doc 16 (D27/D29): o que muda aqui depois do envio precisa chegar ao pré-vendas.
    @Inject(PresalesService) private readonly presales: PresalesService,
  ) {}

  /**
   * Recorte fino de visibilidade (doc 01 §13.3/§13.5, achado 8 da Fase 1 / achado 5 da Fase
   * 2 — adiado até existir dado real de negócio para escopar contra; esta é essa fase).
   * `org_admin`, `executivo-comercial` e `visualizador` enxergam toda a organização (doc 01
   * não define um filtro concreto para eles nesta categoria — não fabricar recorte sem
   * regra explícita, mesmo princípio já usado no `BusinessWriteGuard`). `gestor-comercial`:
   * só oportunidades cujo dono pertence a uma equipe que ele gerencia (`teams.manager_user_
   * id`). `pre-vendas`: só oportunidades vinculadas a ele (dono OU pré-vendas atribuído).
   */
  private resolveViewer(trx: Transaction<Database>, email: string) {
    return resolveOpportunityViewer(trx, email);
  }

  /** Retorna a condição SQL de escopo a aplicar num `.where()`, ou `null` se o perfil vê tudo. */
  private resolveScopeCondition(trx: Transaction<Database>, viewer: ViewerScope) {
    return resolveOpportunityScopeCondition(trx, viewer);
  }

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    query?: string,
    companyId?: string,
    /** U-CRMB-22 onda 4 — filtro de lista por campo personalizado (os dois sempre juntos). */
    customFieldId?: string,
    customFieldValue?: string,
    verticalId?: string,
    subverticalId?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("opportunities")
        .innerJoin("companies", "companies.id", "opportunities.company_id")
        .innerJoin("stages", "stages.id", "opportunities.stage_id")
        .leftJoin("users as owner", "owner.id", "opportunities.owner_user_id")
        .leftJoin("users as presales", "presales.id", "opportunities.presales_user_id")
        .select(DETAIL_COLUMNS);

      // D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026, migration 0105): excluída (lógica, só
      // org_admin, só enquanto aberta) some de toda listagem — a linha continua no banco
      // (auditoria via `audit_opportunities`), só não é mais lida por aqui.
      builder = builder.where("opportunities.deleted_at", "is", null);

      // CMPEX F7 (L7): oportunidade de aditivo não entra em lista, funil nem métrica de negócios
      // (R5 l.123: fora de ganhos, taxa de conversão e ticket médio). Só a aba da Empresa 360
      // (`companyId`) a mostra, como a oportunidade ganha separada que o R5 pede.
      if (!companyId) builder = builder.where("opportunities.kind", "=", "standard");

      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);

      // doc 12 Fase 4: aba "Oportunidades" da Empresa 360 nunca foi religada — reusa este
      // mesmo `list()` filtrado, em vez de um endpoint novo.
      if (companyId) builder = builder.where("opportunities.company_id", "=", companyId);
      if (verticalId) builder = builder.where(filtroDeVertical("vertical_id", verticalId));
      if (subverticalId) builder = builder.where(filtroDeVertical("subvertical_id", subverticalId));

      if (customFieldId) {
        if (!customFieldValue) {
          throw new BadRequestException("informe o valor do campo personalizado escolhido");
        }
        const ids = await resolveCustomFieldListFilterIds(
          trx,
          tenantContext.organizationId,
          "opportunity",
          customFieldId,
          customFieldValue,
        );
        builder =
          ids.length > 0
            ? builder.where("opportunities.id", "in", ids)
            : builder.where(sql<boolean>`false`);
      }

      const trimmed = query?.trim();
      if (trimmed) {
        /**
         * doc 14 Fase 7 (achado real do teste de escopo de `SearchService`, mesmo padrão
         * copiado daqui): SEM os parênteses externos ao redor de toda a expressão OR, o SQL
         * final virava `WHERE (scope) AND (companyId) AND (A) OR (B)` — como AND tem
         * precedência maior que OR, isso equivale a `((scope) AND (companyId) AND (A)) OR (B)`,
         * ou seja, o fallback de trigram (B) sozinho bypassava TANTO o escopo quanto o filtro de
         * empresa. Corrigido envolvendo a expressão inteira, para o AND com `scopeCondition`
         * combinar como `(scope) AND (companyId) AND ((A) OR (B))`, que é o que sempre foi a
         * intenção.
         */
        builder = builder.where(opportunityTextMatch(trimmed));
      }

      const emOrdem = builder.orderBy("opportunities.created_at", "desc").limit(500);
      // Quem casa com todas as palavras vem sozinho; o aproximado só quando ninguém casa.
      const exatas = trimmed ? await emOrdem.where(todasAsPalavras(trimmed)).execute() : [];
      const rows = exatas.length > 0 ? exatas : await emOrdem.execute();
      // U-CRMB-22-LISTA (dono 09/11/2026) — coluna de campo personalizado (`show_in_list`),
      // uma consulta em lote na MESMA trx para a página inteira (nunca N por linha).
      const customFieldsByEntityId = await loadCustomFieldListColumns(
        trx,
        "opportunity",
        rows.map((row) => row.id),
      );
      return rows.map((row) => ({
        ...row,
        customFields: customFieldsByEntityId.get(row.id) ?? {},
      }));
    });
  }

  /** Fuso em que metas e relatórios cortam mês, trimestre e ano. */
  async fusoDaOrganizacao(tenantContext: TenantContext): Promise<string> {
    return withTenant(this.db, tenantContext, (trx) =>
      fusoDaOrganizacao(trx, tenantContext.organizationId),
    );
  }

  /**
   * Oportunidades fechadas (ganhas/perdidas) reais, mesmo recorte de visibilidade de
   * `list()` — usado por `AnalyticsService.closingMetrics()` (win rate, ciclo de vendas,
   * motivo de perda, doc 12 §3 Fase 18). `closedAt` vem de
   * `closingDates()` (pacote `db`, a mesma regra da IA), sobre `opportunity_stage_history` (nunca
   * `opportunities.updated_at`, que muda em qualquer edição posterior ao fechamento, não só
   * nele) — `create()` sempre grava uma linha de histórico na criação, então toda
   * oportunidade tem ao menos uma transição.
   */
  async listClosed(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("opportunities")
        .innerJoin("stages", "stages.id", "opportunities.stage_id")
        .leftJoin("users as owner", "owner.id", "opportunities.owner_user_id")
        .select([
          "opportunities.id",
          "opportunities.name",
          "opportunities.owner_user_id as ownerUserId",
          "owner.name as ownerName",
          "opportunities.origin",
          "stages.type as stageType",
          "opportunities.outcome_reason as outcomeReason",
          "opportunities.value",
          "opportunities.currency",
          "opportunities.created_at as createdAt",
          "opportunities.vertical_id as verticalId",
          sql<
            string | null
          >`(select v.name from verticals v where v.id = opportunities.vertical_id)`.as(
            "verticalName",
          ),
          sql<
            boolean | null
          >`(select v.is_active from verticals v where v.id = opportunities.vertical_id)`.as(
            "verticalActive",
          ),
          "opportunities.subvertical_id as subverticalId",
          sql<
            string | null
          >`(select s.name from subverticals s where s.id = opportunities.subvertical_id)`.as(
            "subverticalName",
          ),
          sql<
            boolean | null
          >`(select s.is_active from subverticals s where s.id = opportunities.subvertical_id)`.as(
            "subverticalActive",
          ),
        ])
        .where("opportunities.status", "in", ["ganha", "perdida"])
        // CMPEX F7 (L7): o aditivo entra só na receita líquida, nunca em contagem, taxa ou ticket.
        .where("opportunities.kind", "=", "standard");

      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);

      const closed = await builder.execute();
      if (closed.length === 0) return [];

      const dates = await closingDates(trx)
        .where(
          "osh.opportunity_id",
          "in",
          closed.map((o) => o.id),
        )
        .execute();
      const closedAtByOpportunity = new Map(dates.map((d) => [d.opportunity_id, d.closed_at]));

      return closed.map((o) => ({ ...o, closedAt: closedAtByOpportunity.get(o.id)! }));
    });
  }

  /**
   * CMPEX F7 (L7) — os deltas ASSINADOS dos aditivos (livro append-only), atribuídos ao dono da
   * venda de origem e sob o mesmo recorte de visibilidade de `list()`. Alimenta só a receita
   * líquida das metas; nunca contagem, taxa de conversão nem ticket médio.
   */
  async listAddendumDeltas(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("opportunity_addendum_ledger as l")
        .innerJoin("opportunities", "opportunities.id", "l.origin_opportunity_id")
        .select([
          "opportunities.owner_user_id as ownerUserId",
          "l.signed_amount_delta as value",
          "l.currency",
          "l.occurred_at as occurredAt",
        ]);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      return builder.execute();
    });
  }

  /** Lê só os campos nativos elegíveis a gancho de automação, com a chave igual ao nome da coluna. */
  private async readAutomationNativeFields(
    trx: Transaction<Database>,
    id: string,
  ): Promise<Record<string, unknown>> {
    return (await readNativeFields(trx, "opportunity", id))!;
  }

  /**
   * U-CRMB-22 onda 4 (GANCHOS reais, dono 09/11/2026). Mesma disciplina de
   * `CompaniesService.triggerFieldChangeAutomation` — "registro arquivado não dispara
   * regra" aqui é redundante com o `deleted_at is null` que `update()` já aplica na busca
   * de `existing` (oportunidade excluída nunca chega a este ponto, 404 antes), mantido por
   * simetria com as outras 3 entidades.
   */
  private async triggerFieldChangeAutomation(
    trx: Transaction<Database>,
    organizationId: string,
    opportunityId: string,
    before: Record<string, unknown>,
  ): Promise<void> {
    if (await isEntityArchivedForAutomation(trx, "opportunity", opportunityId)) return;
    const after = await this.readAutomationNativeFields(trx, opportunityId);
    const changed = diffNativeFields(before, after);
    if (changed.length === 0) return;
    const snapshot = await buildAutomationSnapshot(trx, "opportunity", opportunityId, after);
    await enqueueFieldChangeRuns(
      trx,
      organizationId,
      "opportunity",
      opportunityId,
      changed,
      snapshot,
      `${opportunityId}:${new Date().toISOString()}`,
    );
  }

  /** Junções e filtro que definem "a oportunidade existe" — base do detalhe e de `visibleIds`. */
  private detailSource(trx: Transaction<Database>) {
    return trx
      .selectFrom("opportunities")
      .innerJoin("companies", "companies.id", "opportunities.company_id")
      .innerJoin("stages", "stages.id", "opportunities.stage_id")
      .leftJoin("users as owner", "owner.id", "opportunities.owner_user_id")
      .leftJoin("users as presales", "presales.id", "opportunities.presales_user_id")
      .where("opportunities.deleted_at", "is", null);
  }

  private selectDetail(trx: Transaction<Database>, id: string) {
    return this.detailSource(trx).select(DETAIL_COLUMNS).where("opportunities.id", "=", id);
  }

  /** Dos `ids`, os que `findById` entregaria a este viewer — mesmo recorte, numa transação só. */
  async visibleIds(
    tenantContext: TenantContext,
    viewerEmail: string,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.detailSource(trx)
        .select("opportunities.id")
        .where("opportunities.id", "in", ids);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      return new Set((await builder.execute()).map((row) => row.id));
    });
  }

  /**
   * Fase 2, tarefa C2 — mesma checagem de existência+escopo de `update()` (linhas acima),
   * extraída para ser chamada de DENTRO de uma transação já aberta por outro módulo
   * (`OpportunityEnrichmentSuggestionsService.decide()`/`.desfazer()`). `findById()`/`update()`
   * não servem para isso: cada um abre a PRÓPRIA transação via `withTenant(this.db, ...)` —
   * chamar um deles de dentro de outra transação abriria uma SEGUNDA conexão/transação
   * independente, quebrando a garantia de "aprovar é uma transação só" (UPDATE em
   * `opportunities` + status da sugestão, nunca dois commits separados).
   */
  async assertEditableInTransaction(
    trx: Transaction<Database>,
    viewerEmail: string,
    id: string,
  ): Promise<void> {
    const viewer = await this.resolveViewer(trx, viewerEmail);
    let builder = trx
      .selectFrom("opportunities")
      .select(["id"])
      .where("id", "=", id)
      .where("deleted_at", "is", null);
    const scopeCondition = await this.resolveScopeCondition(trx, viewer);
    if (scopeCondition) builder = builder.where(scopeCondition);
    const existing = await builder.executeTakeFirst();
    if (!existing) throw new NotFoundException("oportunidade não encontrada");
  }

  async findById(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = this.selectDetail(trx, id);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const opportunity = await builder.executeTakeFirst();
      // 404 (não 403) fora do escopo do viewer — não confirma a um Pré-vendas sem vínculo
      // que a oportunidade de outra equipe existe (mesmo princípio de não vazar existência
      // já aplicado em `findById` de companies/people, agora estendido a escopo, não só a
      // tenant).
      if (!opportunity) throw new NotFoundException("oportunidade não encontrada");
      return opportunity;
    });
  }

  /**
   * Doc 14 Fase 5, escopo 2 (D19) — substitui `resolveDefaultPipelineAndStage()`.
   *
   * O pipeline de destino é o que **declara atender aquele tipo de negócio**
   * (`pipelines.deal_type`, migration 0052, único por organização). Só quando o tipo não tem
   * pipeline próprio é que se cai no `is_default` — e o retorno diz que caiu (`routedByDealType
   * = false`), para a tela poder avisar "não existe pipeline de renovação; usando Vendas
   * Diretas" em vez de fingir que roteou.
   */
  /**
   * Delegação: a regra foi extraída para `pipeline-routing.ts` na F6 do doc 16, porque a porta de
   * máquina do PreSales passou a criar oportunidade sem pessoa autenticada e precisava da MESMA
   * resposta. O método continua aqui para não mudar nenhum chamador.
   */
  private async resolvePipelineAndStageFor(trx: Transaction<Database>, dealType: DealType) {
    return resolverPipelineEEtapa(trx, dealType);
  }

  /**
   * Achado real de revisão de segurança (Fase 3, doc 10 §6): FKs de `opportunities` para
   * `companies`/`users` são checadas pelo Postgres IGNORANDO RLS (comportamento documentado
   * do Postgres — integridade referencial sempre bypassa row security). Sem esta validação,
   * um usuário com permissão de escrita podia gravar o UUID de uma empresa/usuário de OUTRO
   * tenant como `companyId`/`ownerUserId`/`presalesUserId` — a FK aceitava silenciosamente
   * (confusão de dado cross-tenant, mesmo sem vazar leitura direta). A query roda dentro da
   * MESMA transação sob `withTenant()`, então RLS já filtra: uma linha de outro tenant
   * simplesmente não existe do ponto de vista desta query, "não encontrado" cobre os dois
   * casos (id inexistente OU de outro tenant) sem diferenciar — não vaza existência.
   */
  /**
   * D-ARQUIVAR (decisão do dono, 09/11/2026) — criar oportunidade nova (ou apontar uma
   * existente para outra empresa) é "referência nova a arquivado": recusado com 400. O
   * `.forUpdate()` trava a linha da empresa pelo resto desta transação, fechando a corrida
   * com `CompaniesService.update()` arquivando a mesma empresa ao mesmo tempo — sem a
   * trava, as duas transações leem "sem oportunidade aberta"/"empresa não arquivada" uma
   * da outra em paralelo (MVCC) e as duas confirmam, deixando a empresa arquivada com uma
   * oportunidade aberta de novo.
   */
  private async assertCompanyInOrg(trx: Transaction<Database>, companyId: string) {
    const row = await trx
      .selectFrom("companies")
      .select(["id", "archived_at as archivedAt"])
      .where("id", "=", companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new BadRequestException("empresa inválida");
    if (row.archivedAt) {
      throw new BadRequestException(
        "empresa está arquivada — não é possível vincular uma oportunidade nova a ela",
      );
    }
  }

  private async assertUserInOrg(trx: Transaction<Database>, userId: string) {
    const row = await trx
      .selectFrom("users")
      .select("id")
      .where("id", "=", userId)
      .executeTakeFirst();
    if (!row) throw new BadRequestException("usuário inválido");
  }

  /**
   * `true` quando o perfil do viewer NÃO enxerga a organização inteira (achado M1 da revisão de
   * segurança da Fase 5). Existe para o módulo de analytics poder recusar servir um agregado
   * organizacional a quem tem recorte, sem duplicar a regra de escopo que vive aqui.
   */
  async viewerHasScopeRestriction(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<boolean> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      return (await this.resolveScopeCondition(trx, viewer)) !== null;
    });
  }

  /**
   * Transições reais de etapa do escopo visível (doc 14 Fase 5 escopo 3) — a matéria-prima de
   * "tempo médio na etapa" e "gargalo". O `OpportunitiesService` é o dono de
   * `opportunity_stage_history` (doc 10 §2 item 3), então a leitura sai daqui e não de um
   * SELECT do módulo de analytics.
   *
   * Toda oportunidade tem ao menos uma linha (a criação, com `from_stage_id` nulo), o que dá o
   * instante de entrada na primeira etapa sem precisar inferir de `created_at`.
   */
  async listStageTransitions(
    tenantContext: TenantContext,
    viewerEmail: string,
    windowDays = STAGE_HISTORY_WINDOW_DAYS,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("opportunity_stage_history as osh")
        .innerJoin("opportunities", "opportunities.id", "osh.opportunity_id")
        .innerJoin("stages as to_stage", "to_stage.id", "osh.to_stage_id")
        .select([
          "osh.opportunity_id as opportunityId",
          "osh.from_stage_id as fromStageId",
          "osh.to_stage_id as toStageId",
          "to_stage.name as toStageName",
          "to_stage.type as toStageType",
          "to_stage.stage_order as toStageOrder",
          "to_stage.pipeline_id as pipelineId",
          "osh.changed_at as changedAt",
          "opportunities.status",
          "opportunities.value",
          "opportunities.currency",
          "opportunities.owner_user_id as ownerUserId",
          "opportunities.deal_type as dealType",
        ])
        .where("opportunities.deleted_at", "is", null)
        .where("opportunities.kind", "=", "standard")
        .where(passagemNaoRepetida("osh"));
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) builder = builder.where(scopeCondition);
      // Achado M4 da revisão de segurança da Fase 5: `opportunity_stage_history` é append-only e
      // cresce sem teto; ler a série inteira a cada abertura da tela de Pipeline é custo que só
      // piora com o tempo. A janela é o recorte honesto — e a tela já exibe desde quando o
      // histórico considerado começa, então o número não fica mentindo sobre a base.
      return builder
        .where("osh.changed_at", ">=", sql<Date>`now() - make_interval(days => ${windowDays})`)
        .orderBy("osh.changed_at", "asc")
        .execute();
    });
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateOpportunityDto) {
    return withTenant(this.db, tenantContext, (trx) =>
      this.createInTransaction(trx, tenantContext, viewerEmail, dto),
    );
  }

  /** Também usada na conversão do lead (e na confirmação de um documento): um único commit. */
  async createInTransaction(
    trx: Transaction<Database>,
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateOpportunityDto,
  ) {
    // Achado 1.2 item 4 (doc 10 §6), repetido aqui: o ator de `opportunity_stage_history.changed_by_user_id`
    // é resolvido como `users.id` real por e-mail, mesmo padrão de `resolveViewer()` (herança de
    // quando o `sub` do token não era o `users.id`; desde a F4 do doc 17 é).
    const actor = await this.resolveViewer(trx, viewerEmail);
    await this.assertCompanyInOrg(trx, dto.companyId);
    // CMCRM-Q2 (dono, 28/11/2026): dono NOVO de oportunidade é usuário ATIVO (mesma regra de
    // empresa/pessoa/R06). Só vale para destino novo; oportunidade antiga de dono inativado não é reescrita.
    if (dto.ownerUserId) await assertOwnerAssignable(trx, dto.ownerUserId);
    if (dto.presalesUserId) await this.assertUserInOrg(trx, dto.presalesUserId);
    const dealType: DealType = dto.dealType ?? "nova_venda";
    const defaults =
      dto.pipelineId && dto.stageId ? null : await this.resolvePipelineAndStageFor(trx, dealType);
    const pipelineId = dto.pipelineId ?? defaults!.pipelineId;
    const stageId = dto.stageId ?? defaults!.stageId;
    // Pipeline explícito é permitido pelo contrato (nenhuma tela usa hoje), mas mandar uma
    // renovação para um pipeline que declara atender nova venda é incoerência silenciosa: a
    // oportunidade some do funil de renovação sem ninguém perceber. Pipeline SEM tipo aceita
    // qualquer coisa — é o caso de uso do funil manual.
    if (dto.pipelineId) {
      const target = await trx
        .selectFrom("pipelines")
        .select(["deal_type as dealType", "name"])
        .where("id", "=", dto.pipelineId)
        .executeTakeFirst();
      if (!target) throw new BadRequestException("pipeline inválido");
      if (target.dealType !== null && target.dealType !== dealType) {
        throw new BadRequestException(
          `o pipeline "${target.name}" atende ${DEAL_TYPE_LABEL[target.dealType]}, não ${DEAL_TYPE_LABEL[dealType]}`,
        );
      }
    }
    // Fase 22 (doc 12): mesma regra de "etapa desativada não pode receber oportunidade" quando o
    // caller informa stageId explícito (nenhuma tela hoje faz isso, mas o contrato do endpoint permite).
    if (dto.stageId) {
      // Mesmo achado MÉDIO acima, aplicado à criação: `dto.pipelineId`/`dto.stageId` são campos
      // independentes no DTO — sem esta checagem dava pra criar a oportunidade com um par
      // pipeline/etapa inconsistente entre si.
      const explicitStage = await trx
        .selectFrom("stages")
        .select(["is_active as isActive", "pipeline_id as pipelineId", "type"])
        .where("id", "=", dto.stageId)
        .executeTakeFirst();
      if (!explicitStage || !explicitStage.isActive || explicitStage.pipelineId !== pipelineId) {
        throw new BadRequestException("etapa inválida, desativada ou de outro pipeline");
      }
      // CRM-Q3 (c), decisão do dono 15/12/2026 ("Bloquear"): oportunidade não nasce já ganha ou
      // perdida — o fechamento passa sempre por `moveStage`, que aplica as regras (motivo da
      // perda, itens, aviso de ganho, trilha de valor). Antes, a linha entrava com status
      // 'aberta' numa etapa de fechamento: etapa e status discordavam e nenhuma regra rodava.
      if (explicitStage.type !== "aberta") {
        throw new BadRequestException(
          "Uma oportunidade nova não pode nascer em etapa ganha ou perdida. Crie-a em uma etapa aberta e feche pela movimentação de etapa, que aplica as regras de fechamento.",
        );
      }
    }

    const escolha = await resolverEscolha(trx, dto);

    const inserted = await trx
      .insertInto("opportunities")
      .values({
        deal_type: dealType,
        organization_id: tenantContext.organizationId,
        name: dto.name,
        company_id: dto.companyId,
        pipeline_id: pipelineId,
        stage_id: stageId,
        // CRM-B / A-NEW-01 (dono, 06/12/2026): sem responsável informado, o dono é QUEM CRIOU
        // (mesmo precedente de `LeadsService.convert`) — a oportunidade nunca nasce invisível
        // para o próprio criador nem cai na fila sem-dono por omissão de tela.
        owner_user_id: dto.ownerUserId ?? actor.userId,
        presales_user_id: dto.presalesUserId ?? null,
        origin: dto.origin ?? null,
        value: dto.value ?? 0,
        currency: dto.currency ?? "BRL",
        expected_close_date: dto.expectedCloseDate ?? null,
        probability: dto.probability ?? null,
        next_action: dto.nextAction ?? null,
        next_action_date: dto.nextActionDate ?? null,
        risks: dto.risks ?? [],
        vertical_id: escolha?.verticalId ?? null,
        subvertical_id: escolha?.subverticalId ?? null,
        last_contact_at: new Date().toISOString(),
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    // CRM-VIDEO3: a empresa sem responsável acompanha o dono da oportunidade nova.
    await empresaAcompanhaDono(trx, [dto.companyId], dto.ownerUserId ?? actor.userId);

    await trx
      .insertInto("opportunity_stage_history")
      .values({
        organization_id: tenantContext.organizationId,
        opportunity_id: inserted.id,
        from_stage_id: null,
        to_stage_id: stageId,
        changed_by_user_id: actor.userId,
      })
      .execute();

    // F4 do doc 16 (D21): a primeira linha da trilha. Uma oportunidade que nasce com valor nasce
    // com uma ESTIMATIVA, e é contra ela que a conta do pré-vendas vai ser comparada depois.
    await this.valueTrail.registrarValorInicialNaTransacao(trx, tenantContext.organizationId, {
      opportunityId: inserted.id,
      valor: dto.value ?? 0,
      moeda: dto.currency ?? "BRL",
      usuarioId: actor.userId,
      stageId,
    });

    await setManyCustomFieldsOnCreate(
      trx,
      tenantContext.organizationId,
      "opportunity",
      inserted.id,
      dto.customFields,
    );

    const nativeFields = await this.readAutomationNativeFields(trx, inserted.id);
    const snapshot = await buildAutomationSnapshot(trx, "opportunity", inserted.id, nativeFields);
    await enqueueAutomationRuns(trx, tenantContext.organizationId, {
      entityType: "opportunity",
      entityId: inserted.id,
      triggerType: "registro_criado",
      snapshot,
      dedupeToken: inserted.id,
      triggerEvent: "opportunity.created",
    });

    return this.selectDetail(trx, inserted.id).executeTakeFirstOrThrow();
  }

  /**
   * Achado real de revisão de segurança (Fase 3, doc 10 §6, severidade alta): `update()`
   * não aplicava `resolveScopeCondition` — um perfil escopado (Gestor: só a equipe;
   * Pré-vendas: só vinculadas) conseguia editar/ler de volta uma oportunidade de OUTRA
   * equipe/sem vínculo só sabendo o UUID, já que `BusinessWriteGuard` é binário (escreve/
   * não escreve, não sabe de escopo). Corrigido aplicando o MESMO filtro de `findById` na
   * busca de `existing` — 404 (não 403) se fora do escopo, mesmo padrão de não vazar
   * existência já usado em `findById`/`listSlaEvents`.
   */
  async update(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: UpdateOpportunityDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("opportunities")
        .select([
          "id",
          "company_id as companyId",
          "owner_user_id as ownerUserId",
          "vertical_id as verticalId",
          "subvertical_id as subverticalId",
          "status",
          "currency",
        ])
        .where("id", "=", id)
        .where("deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.forUpdate().executeTakeFirst();
      if (!existing) throw new NotFoundException("oportunidade não encontrada");
      const beforeNativeFields = await this.readAutomationNativeFields(trx, id);
      const antes = await this.linhaGravada(trx, id);

      /*
       * U-CRMB-04-RESSALVA-UPDATE (QA F3, 09/11/2026): só valida a empresa quando o vínculo
       * MUDA. Antes, qualquer PATCH que reenviasse o mesmo companyId (ou editasse outro campo
       * junto, caso comum no formulário) caía em `assertCompanyInOrg` e recusava com 400 se a
       * empresa já vinculada tivesse sido arquivada depois — mesmo sem reatribuir nada, o que
       * contraria D-ARQUIVAR: registro antigo não é reescrito/recusado por arquivamento
       * posterior, só referência NOVA a arquivado é.
       */
      if (dto.companyId !== undefined && dto.companyId !== existing.companyId) {
        await this.assertCompanyInOrg(trx, dto.companyId);
      }
      // CMCRM-Q2: só exige dono ativo quando o dono MUDA — reenviar o mesmo dono (hoje inativo) não recusa.
      if (dto.ownerUserId && dto.ownerUserId !== existing.ownerUserId) {
        await assertOwnerAssignable(trx, dto.ownerUserId);
      }
      if (dto.presalesUserId) await this.assertUserInOrg(trx, dto.presalesUserId);

      /*
       * F4 do doc 16 (D21): o valor NÃO é escrito aqui. Ele passa pela trilha, que lê o valor
       * anterior, aplica o novo e grava a linha na MESMA transação — e é essa transação única que
       * torna impossível existir valor aplicado sem rastro. Esta é a origem `vendedor`, a que
       * fecha o par do KPI de estimativa contra realidade: sem ela, a trilha só teria as correções
       * vindas do PreSales e não haveria estimativa alguma contra a qual comparar.
       *
       * Vem ANTES do `set` de propósito: depois, o valor anterior já teria sido sobrescrito e a
       * trilha registraria "de X para X".
       */
      if (dto.value !== undefined) {
        await this.valueTrail.registrarNaTransacao(trx, tenantContext.organizationId, {
          opportunityId: id,
          novoValor: dto.value,
          moeda: dto.currency,
          origem: "vendedor",
          usuarioId: viewer.userId,
        });
      } else if (dto.currency !== undefined && dto.currency !== existing.currency) {
        // Trocar só a moeda também troca a quantia: a mesma trava vale.
        await assertValorLivre(trx, id);
      }

      /*
       * O `set` é montado ANTES de ser aplicado, e só é aplicado se tiver alguma coluna.
       *
       * Tirar `value` daqui (ele agora passa pela trilha) criou a possibilidade de o objeto ficar
       * VAZIO — e uma edição que só mexe no valor é o caso mais comum de todos. Kysely gera
       * `update opportunities set where id = ...` para um `set` vazio, que o Postgres recusa com
       * "syntax error at or near where": um 500 numa operação que funcionou. Um teste de
       * integração desta fase pegou isso na primeira execução.
       */
      const motivoEditado =
        dto.outcomeReason !== undefined && existing.status === "perdida"
          ? await validarMotivoDaPerda(trx, dto.outcomeReason)
          : dto.outcomeReason;
      const escolha = await resolverEscolha(trx, dto, existing);
      const mudancas = {
        ...(escolha &&
        (escolha.verticalId !== existing.verticalId ||
          escolha.subverticalId !== existing.subverticalId)
          ? { vertical_id: escolha.verticalId, subvertical_id: escolha.subverticalId }
          : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.companyId !== undefined ? { company_id: dto.companyId } : {}),
        ...(dto.ownerUserId !== undefined ? { owner_user_id: dto.ownerUserId } : {}),
        ...(dto.presalesUserId !== undefined ? { presales_user_id: dto.presalesUserId } : {}),
        ...(dto.origin !== undefined ? { origin: dto.origin } : {}),
        ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
        ...(dto.expectedCloseDate !== undefined
          ? { expected_close_date: dto.expectedCloseDate }
          : {}),
        ...(dto.probability !== undefined ? { probability: dto.probability } : {}),
        ...(dto.nextAction !== undefined ? { next_action: dto.nextAction } : {}),
        ...(dto.nextActionDate !== undefined ? { next_action_date: dto.nextActionDate } : {}),
        ...(motivoEditado !== undefined ? { outcome_reason: motivoEditado } : {}),
        ...(dto.latestProposalSummary !== undefined
          ? { latest_proposal_summary: dto.latestProposalSummary }
          : {}),
        ...(dto.risks !== undefined ? { risks: dto.risks } : {}),
        // Reclassificar NÃO move de pipeline (mesma regra da migração declarada na 0052:
        // negócio real não muda de etapa sem ação humana). Quem quiser mover chama
        // `POST /opportunities/:id/reroute`, que é explícito e grava histórico.
        ...(dto.dealType !== undefined ? { deal_type: dto.dealType } : {}),
      };

      if (Object.keys(mudancas).length > 0) {
        await trx.updateTable("opportunities").set(mudancas).where("id", "=", id).execute();
      }
      // CRM-VIDEO3: oportunidade que recebe dono leva a empresa sem responsável junto.
      if (dto.ownerUserId) {
        await empresaAcompanhaDono(trx, [dto.companyId ?? existing.companyId], dto.ownerUserId);
      }

      await this.triggerFieldChangeAutomation(
        trx,
        tenantContext.organizationId,
        id,
        beforeNativeFields,
      );

      // F7 (D27): o que mudou chega ao pré-vendas como atualização visível. Entra na fila de
      // saída nesta mesma transação; edição que não mexeu em nada não é mudança.
      // LOTE27: decide pelo que foi GRAVADO, não pelos campos presentes no pedido: o diálogo de
      // edição reenvia o nome mesmo sem mudança, e isso repunha o envio apagado pela retenção.
      if (antes !== (await this.linhaGravada(trx, id))) {
        await this.presales.avisarMudancaDaOportunidade(
          trx,
          tenantContext.organizationId,
          viewerEmail,
          id,
          "A oportunidade foi editada no CRM depois do envio.",
        );
      }
      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /** A linha como está no banco, para saber se a edição mudou alguma coisa. */
  private async linhaGravada(trx: Transaction<Database>, id: string): Promise<string> {
    const { rows } = await sql<{ linha: string }>`select (to_jsonb(o) - 'updated_at')::text as linha
      from opportunities o where o.id = ${id}`.execute(trx);
    return rows[0]!.linha;
  }

  /**
   * `POST /opportunities/:id/reroute` (doc 14 Fase 5 escopo 2) — move a oportunidade para o
   * pipeline que atende o tipo de negócio DELA.
   *
   * Existe porque reclassificar não move (ver `update()`): sem este endpoint, uma
   * oportunidade marcada como renovação depois de criada ficaria para sempre no funil de nova
   * venda, e a única saída seria SQL. É ação humana explícita, grava
   * `opportunity_stage_history` como qualquer outra movimentação, e escolhe a etapa de destino
   * por `key` igual (funis criados a partir do mesmo seed compartilham as chaves) caindo na
   * primeira etapa ativa quando não há correspondência — nunca numa etapa `ganha`/`perdida`,
   * que faria a oportunidade nascer fechada no funil novo.
   */
  async reroute(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existingBuilder = trx
        .selectFrom("opportunities")
        .innerJoin("stages", "stages.id", "opportunities.stage_id")
        .select([
          "opportunities.id",
          "opportunities.deal_type as dealType",
          "opportunities.pipeline_id as pipelineId",
          "opportunities.stage_id as stageId",
          "stages.key as stageKey",
        ])
        .where("opportunities.id", "=", id)
        .where("opportunities.deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      const existing = await existingBuilder.forUpdate("opportunities").executeTakeFirst();
      if (!existing) throw new NotFoundException("oportunidade não encontrada");

      const target = await trx
        .selectFrom("pipelines")
        .select(["id", "name"])
        .where("deal_type", "=", existing.dealType)
        .executeTakeFirst();
      if (!target) {
        throw new BadRequestException(
          `nenhum pipeline atende ${DEAL_TYPE_LABEL[existing.dealType]} — defina o tipo de negócio de um pipeline na Administração`,
        );
      }
      if (target.id === existing.pipelineId) {
        throw new BadRequestException("a oportunidade já está no pipeline do tipo de negócio dela");
      }

      const stages = await trx
        .selectFrom("stages")
        .select(["id", "key", "type", "stage_order as order"])
        .where("pipeline_id", "=", target.id)
        .where("is_active", "=", true)
        .orderBy("stage_order", "asc")
        .execute();
      const openStages = stages.filter((stage) => stage.type === "aberta");
      const destination =
        openStages.find((stage) => stage.key === existing.stageKey) ?? openStages[0];
      if (!destination)
        throw new BadRequestException(`o pipeline "${target.name}" não tem etapa aberta ativa`);

      await trx
        .updateTable("opportunities")
        .set({ pipeline_id: target.id, stage_id: destination.id })
        .where("id", "=", id)
        .execute();
      await trx
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: tenantContext.organizationId,
          opportunity_id: id,
          from_stage_id: existing.stageId,
          to_stage_id: destination.id,
          changed_by_user_id: viewer.userId,
        })
        .execute();

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * `PATCH /opportunities/:id/stage` — regra real de backend (item 43 do doc08, agora não
   * só front): a etapa de destino carrega `requires_next_action`/`requires_expected_close_
   * date` (dado, não fixture); se a oportunidade (já persistida OU o corpo deste request)
   * não tiver os campos exigidos, 400 real — o Kanban do protótipo já pedia esses campos
   * antes de mover (`pendingValidation`), este endpoint é o que torna essa exigência real
   * mesmo para quem chamar a API direto (curl, outro cliente).
   *
   * `last_contact_at` é atualizado aqui (e em `create()`) — únicos dois sinais reais de
   * contato disponíveis nesta fase, antes de `communications` (Fase 5) existir para prover
   * eventos de contato de verdade; decisão registrada em doc 10 §6 (placeholder honesto,
   * mesmo padrão já usado para o limite de import de CSV na Fase 2), não fabricar um sinal
   * de "contato" que não existe ainda.
   */
  async moveStage(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: MoveStageDto,
  ) {
    // S-CRM-07 (dono, 06/12/2026): ganha/perdida PODE voltar a aberta; sai do desfecho e o aviso ao
    // PreSales diz que foi reabertura.
    let reaberta = false;
    return withTenant(this.db, tenantContext, async (trx) => {
      const actor = await this.resolveViewer(trx, viewerEmail);
      // Achado real de revisão de segurança (Fase 3, doc 10 §6, severidade alta) — mesmo
      // problema de `update()`: sem este filtro, um perfil escopado conseguia mover de
      // etapa uma oportunidade fora do seu escopo de visibilidade.
      let existingBuilder = trx
        .selectFrom("opportunities")
        .select([
          "id",
          "pipeline_id as pipelineId",
          "stage_id as stageId",
          "status",
          "next_action as nextAction",
          "expected_close_date as expectedCloseDate",
          "value",
          "outcome_reason as outcomeReason",
        ])
        .where("id", "=", id)
        .where("deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, actor);
      if (scopeCondition) existingBuilder = existingBuilder.where(scopeCondition);
      // Travada até o commit: o segundo clique espera e lê a etapa já mudada.
      const existing = await existingBuilder.forUpdate().executeTakeFirst();
      if (!existing) throw new NotFoundException("oportunidade não encontrada");
      // S-CRM-07: mover para a MESMA etapa é recusado — não grava histórico, não enfileira
      // automação `mudanca_etapa` e não avisa o PreSales (antes: 200 e tudo isso disparava).
      if (existing.stageId === dto.stageId)
        throw new BadRequestException("a oportunidade já está nesta etapa");

      const targetStage = await trx
        .selectFrom("stages")
        .select([
          "id",
          "pipeline_id as pipelineId",
          "type",
          "requires_next_action as requiresNextAction",
          "requires_expected_close_date as requiresExpectedCloseDate",
          "is_active as isActive",
        ])
        .where("id", "=", dto.stageId)
        .executeTakeFirst();
      if (!targetStage) throw new BadRequestException("etapa de destino inválida");
      // Fase 22 (doc 12): etapa desativada não recebe mais movimentação manual — histórico de quem
      // já está nela não é afetado, só a entrada de uma oportunidade nova.
      if (!targetStage.isActive)
        throw new BadRequestException("etapa desativada não pode receber oportunidades");
      // Achado MÉDIO da revisão de segurança da Fase 22 (doc 12 §6): antes de múltiplos pipelines
      // por organização, `stage.pipeline_id` sempre coincidia trivialmente com o único pipeline da
      // org — inalcançável. Com N pipelines, sem esta checagem dava pra mover a oportunidade para
      // uma etapa de um pipeline DIFERENTE do gravado em `opportunities.pipeline_id` (que
      // `moveStage` nunca atualiza), deixando `pipeline_id`/`stage_id` inconsistentes na mesma
      // linha — não é falha de isolamento entre tenants (RLS protege), é integridade lógica.
      if (targetStage.pipelineId !== existing.pipelineId) {
        throw new BadRequestException("etapa de destino pertence a outro pipeline");
      }

      const nextAction = dto.nextAction ?? existing.nextAction;
      // Reabrir: a data passada é a do fechamento desfeito, não uma previsão.
      const dataDesfeita =
        targetStage.type === "aberta" &&
        existing.status !== "aberta" &&
        !!existing.expectedCloseDate &&
        existing.expectedCloseDate.toISOString().slice(0, 10) <
          new Date().toISOString().slice(0, 10);
      const existingExpectedCloseDate =
        existing.expectedCloseDate && !dataDesfeita
          ? existing.expectedCloseDate.toISOString()
          : null;
      // A previsão é outra informação: a data da venda só a preenche quando ela está vazia.
      const expectedCloseDate =
        dto.expectedCloseDate ?? existingExpectedCloseDate ?? dto.effectiveCloseDate ?? null;
      const missing: string[] = [];
      if (targetStage.requiresNextAction && !nextAction) missing.push("nextAction");
      if (targetStage.requiresExpectedCloseDate && !expectedCloseDate)
        missing.push("expectedCloseDate");
      if (missing.length > 0) {
        throw new BadRequestException(
          `campos obrigatórios ausentes para mover para esta etapa: ${missing.join(", ")}`,
        );
      }
      /*
       * D-GANHO-PERDA (decisão do dono, 08/11/2026): ganho exige valor > 0 e data de
       * fechamento; perda exige motivo de uma lista fechada quando a organização já
       * cadastrou algum motivo em `taxonomy_terms` (kind 'loss_reason') — enquanto a lista
       * estiver vazia, o motivo segue texto livre (mesmo espírito documentado em
       * `taxonomy.seed.ts`), mas com um mínimo de conteúdo real. Só vale para a TRANSIÇÃO
       * NOVA: histórico já gravado (oportunidade ganha sem valor, p.ex.) não é tocado aqui.
       */
      if (targetStage.type === "ganha") {
        const valorAtual = existing.value === null ? 0 : Number(existing.value);
        if (valorAtual <= 0) {
          throw new BadRequestException(
            "o valor da oportunidade deve ser maior que zero para marcar como ganha",
          );
        }
        if (!expectedCloseDate) {
          throw new BadRequestException(
            "a data de fechamento é obrigatória para marcar como ganha",
          );
        }
        // CMPEX F7 (C13): opção por organização, padrão desligada.
        await assertGanhoComPropostaAceita(trx, tenantContext.organizationId, existing.id);
      }
      let motivoDaPerda: string | null = null;
      if (targetStage.type === "perdida") {
        if (!dto.outcomeReason?.trim()) {
          throw new BadRequestException(
            "outcomeReason é obrigatório ao mover para uma etapa de perda",
          );
        }
        motivoDaPerda = await validarMotivoDaPerda(trx, dto.outcomeReason);
      }

      const status = targetStage.type === "aberta" ? "aberta" : targetStage.type;
      // S-CRM-07: voltar de ganha/perdida para aberta limpa o desfecho (`outcome_reason`); o
      // evento fica em `opportunity_stage_history` (from = etapa terminal, to = etapa aberta).
      reaberta = status === "aberta" && existing.status !== "aberta";

      await trx
        .updateTable("opportunities")
        .set({
          stage_id: dto.stageId,
          status,
          next_action: nextAction ?? null,
          expected_close_date: expectedCloseDate ?? null,
          outcome_reason: status === "aberta" ? null : (motivoDaPerda ?? dto.outcomeReason ?? null),
          last_contact_at: new Date().toISOString(),
        })
        .where("id", "=", id)
        .execute();

      const ganhoNovo = status === "ganha" && existing.status !== "ganha";
      if (dto.effectiveCloseDate && !ganhoNovo) {
        throw new BadRequestException(
          "a data da venda só entra no ganho; para corrigir use a correção da data da venda",
        );
      }

      const historico = await trx
        .insertInto("opportunity_stage_history")
        .values({
          organization_id: tenantContext.organizationId,
          opportunity_id: id,
          from_stage_id: existing.stageId,
          to_stage_id: dto.stageId,
          changed_by_user_id: actor.userId,
          // CRM-G3b: a reabertura guarda o desfecho que está sendo desfeito (a coluna da
          // oportunidade é limpa acima); movimentação comum deixa as duas nulas.
          reopened_from_status: reaberta ? (existing.status as "ganha" | "perdida") : null,
          reopened_from_outcome_reason: reaberta ? (existing.outcomeReason ?? null) : null,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      if (dto.effectiveCloseDate) {
        await registrarDataDaVenda(trx, {
          organizationId: tenantContext.organizationId,
          opportunityId: id,
          historyId: historico.id,
          data: dto.effectiveCloseDate,
          anterior: null,
          justificativa: dto.justification,
          autorId: actor.userId,
        });
      }

      /*
       * HML87: o aviso de aceite do cliente (`?ganhar=1`) só vira lido quando o ganho acontece —
       * abrir o diálogo e cancelar o deixa não lido. Fechado o ganho, o aviso de quem quer que o
       * tenha recebido perdeu o objeto.
       */
      if (status === "ganha") {
        await trx
          .updateTable("notifications")
          .set({ read_at: new Date().toISOString() })
          .where("read_at", "is", null)
          .where("route", "in", [
            `/opportunities/${id}?ganhar=1`,
            `/app/opportunities/${id}?ganhar=1`,
          ])
          .execute();
      }

      /**
       * U-CRMB-22 onda 4 (GANCHO real, D-AUTOMACOES, dono 09/11/2026). `mudanca_etapa` só
       * existe para `opportunity` (`isStageTriggerAllowed`) — gancho único desta entidade,
       * na MESMA transação que grava a movimentação.
       */
      const nativeFields = await this.readAutomationNativeFields(trx, id);
      const snapshot = await buildAutomationSnapshot(trx, "opportunity", id, {
        ...nativeFields,
        stage_id: dto.stageId,
        status,
      });
      await enqueueAutomationRuns(trx, tenantContext.organizationId, {
        entityType: "opportunity",
        entityId: id,
        triggerType: "mudanca_etapa",
        snapshot,
        dedupeToken: `${id}:${dto.stageId}:${new Date().toISOString()}`,
        triggerEvent: `opportunity.stage_changed:${existing.stageId}->${dto.stageId}`,
      });

      /*
       * F7 do doc 16 (D27, e D29 para a perda). "Oportunidade perdida AVISA, e quem assumiu decide
       * encerrar ou concluir": a perda é uma atualização, não um caminho próprio. Entra na fila
       * de saída nesta mesma transação.
       */
      const detalhe = await this.selectDetail(trx, id).executeTakeFirstOrThrow();
      const motivo = detalhe.outcomeReason ? `: ${detalhe.outcomeReason}` : ".";
      await this.presales.avisarMudancaDaOportunidade(
        trx,
        tenantContext.organizationId,
        viewerEmail,
        id,
        detalhe.status === "perdida"
          ? `A oportunidade foi marcada como PERDIDA no CRM${motivo} Isto é um aviso — quem assumiu decide encerrar ou concluir.`
          : reaberta
            ? "A oportunidade foi REABERTA no CRM (voltou de ganha/perdida para uma etapa aberta)."
            : "A oportunidade mudou de etapa no CRM.",
      );
      return detalhe;
    });
  }

  /**
   * `PATCH /opportunities/:id/sale-date` (R4-8.3): corrige a data de uma venda já ganha. A linha
   * antiga fica; a nova passa a valer, e metas e relatórios dos dois períodos se recalculam na leitura.
   */
  async corrigirDataDaVenda(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    dto: SaleDateDto,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const actor = await this.resolveViewer(trx, viewerEmail);
      let builder = trx
        .selectFrom("opportunities")
        .select(["id", "status"])
        .where("id", "=", id)
        .where("deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, actor);
      if (scopeCondition) builder = builder.where(scopeCondition);
      const existing = await builder.forUpdate().executeTakeFirst();
      if (!existing) throw new NotFoundException("oportunidade não encontrada");
      if (existing.status !== "ganha") {
        throw new BadRequestException("só venda ganha tem data da venda");
      }
      const ganho = await trx
        .selectFrom("opportunity_stage_history as osh")
        .innerJoin("stages as para", "para.id", "osh.to_stage_id")
        .leftJoin("stages as de", "de.id", "osh.from_stage_id")
        .select(["osh.id", "osh.changed_at as em"])
        .where("osh.opportunity_id", "=", id)
        .where("para.type", "=", "ganha")
        .where(sql<boolean>`de.type is distinct from 'ganha'`)
        .orderBy("osh.changed_at", "desc")
        .limit(1)
        .executeTakeFirst();
      if (!ganho) throw new BadRequestException("esta venda não tem registro de ganho");
      const confirmada = await trx
        .selectFrom("opportunity_win_dates")
        .select(sql<string>`effective_date::text`.as("data"))
        .where("history_id", "=", ganho.id)
        .orderBy("recorded_at", "desc")
        .limit(1)
        .executeTakeFirst();
      const fuso = await fusoDaOrganizacao(trx, tenantContext.organizationId);
      const anterior = confirmada?.data ?? diaNoFuso(new Date(ganho.em), fuso);
      if (anterior === dto.effectiveCloseDate) {
        throw new BadRequestException("a venda já está nesta data");
      }
      await registrarDataDaVenda(trx, {
        organizationId: tenantContext.organizationId,
        opportunityId: id,
        historyId: ganho.id,
        data: dto.effectiveCloseDate,
        anterior,
        justificativa: dto.justification,
        autorId: actor.userId,
      });
      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /**
   * `sla_events` é gravado só pela activity do Temporal (`infra/temporal/src/activities.ts`,
   * ADR 0003) — exceção documentada e deliberada ao module boundary (doc06 §3.1): não existe
   * um "módulo Temporal" na malha de módulos Nest para ser dono da tabela, então
   * `opportunities` (dona da entidade pai) expõe a leitura, mesmo espírito do pool dedicado
   * `cmcrm_bootstrap` já usado na Fase 1 para o caso "não há um dono Nest óbvio ainda".
   * Único propósito desta rota nesta fase: tornar o alerta de SLA observável pela própria
   * API (doc 10 §3, critério "confirme que a reatribuição/alerta aconteceu"), não só via
   * inspeção direta do banco no e2e.
   */
  async listSlaEvents(tenantContext: TenantContext, viewerEmail: string, opportunityId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existsBuilder = trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", opportunityId)
        .where("deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existsBuilder = existsBuilder.where(scopeCondition);
      const exists = await existsBuilder.executeTakeFirst();
      if (!exists) throw new NotFoundException("oportunidade não encontrada");

      return trx
        .selectFrom("sla_events")
        .select([
          "id",
          "kind",
          "days_since_last_contact as daysSinceLastContact",
          // Fase 21 (doc 12 §3, Tema 8 Parte A) — só preenchida para `kind: 'fechamento_atrasado'` (migration 0030).
          "days_overdue as daysOverdue",
          "previous_owner_user_id as previousOwnerUserId",
          "new_owner_user_id as newOwnerUserId",
          "detail",
          "created_at as createdAt",
        ])
        .where("opportunity_id", "=", opportunityId)
        .orderBy("created_at", "desc")
        .execute();
    });
  }

  /**
   * CRM-G3b — reaberturas da oportunidade (ganha/perdida -> aberta): o desfecho anterior, o
   * motivo da perda, quem reabriu e quando. Mesmo recorte de visibilidade de `findById`.
   */
  async listReopenings(tenantContext: TenantContext, viewerEmail: string, opportunityId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existsBuilder = trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", opportunityId)
        .where("deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existsBuilder = existsBuilder.where(scopeCondition);
      if (!(await existsBuilder.executeTakeFirst())) {
        throw new NotFoundException("oportunidade não encontrada");
      }
      return trx
        .selectFrom("opportunity_stage_history as osh")
        .leftJoin("users as actor", "actor.id", "osh.changed_by_user_id")
        .select([
          "osh.id",
          "osh.reopened_from_status as previousStatus",
          "osh.reopened_from_outcome_reason as previousOutcomeReason",
          "osh.from_stage_id as fromStageId",
          "osh.to_stage_id as toStageId",
          "osh.changed_by_user_id as changedByUserId",
          "actor.name as changedByName",
          "osh.changed_at as changedAt",
        ])
        .where("osh.opportunity_id", "=", opportunityId)
        .where("osh.reopened_from_status", "is not", null)
        .where(passagemNaoRepetida("osh"))
        .orderBy("osh.changed_at", "desc")
        .execute();
    });
  }

  /**
   * CRM-CADEIA — linha do tempo do NEGÓCIO (decisão do dono, 14/12/2026): os marcos da oportunidade,
   * das propostas e das aprovações dela, sem o detalhe técnico da auditoria. Mesmo recorte de
   * visibilidade de `findById` (quem não vê a oportunidade recebe 404); o que cada linha mostra é
   * escolhido em `marcosDoNegocio`. `GET /audit-log` (trilha completa) continua do Administrador.
   */
  async listTimeline(tenantContext: TenantContext, viewerEmail: string, opportunityId: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      let existsBuilder = trx
        .selectFrom("opportunities")
        .select("id")
        .where("id", "=", opportunityId)
        .where("deleted_at", "is", null);
      const scopeCondition = await this.resolveScopeCondition(trx, viewer);
      if (scopeCondition) existsBuilder = existsBuilder.where(scopeCondition);
      if (!(await existsBuilder.executeTakeFirst())) {
        throw new NotFoundException("oportunidade não encontrada");
      }
      const propostas = await trx
        .selectFrom("proposals")
        .select("id")
        .where("opportunity_id", "=", opportunityId)
        .execute();
      const proposalIds = propostas.map((p) => p.id);
      const aprovacoes = await trx
        .selectFrom("approvals")
        .select("id")
        .where((eb) =>
          proposalIds.length > 0
            ? eb.or([
                eb("related_opportunity_id", "=", opportunityId),
                eb("related_proposal_id", "in", proposalIds),
              ])
            : eb("related_opportunity_id", "=", opportunityId),
        )
        .execute();
      const cancelamentos = await trx
        .selectFrom("presales_demand_cancellations")
        .select(["id", "justification", "decision_note as nota"])
        .where("opportunity_id", "=", opportunityId)
        .execute();
      const entityIds = [
        opportunityId,
        ...proposalIds,
        ...aprovacoes.map((a) => a.id),
        ...cancelamentos.map((c) => c.id),
      ];
      const linhas = await trx
        .selectFrom("audit_log")
        .leftJoin("users as actor", "actor.id", "audit_log.actor_user_id")
        .select([
          "audit_log.id",
          "audit_log.created_at as createdAt",
          // autor pseudonimizado pela eliminação não tem linha em `users`: não é "o sistema"
          sql<string | null>`case when audit_log.actor_user_id is null then null
            else coalesce(actor.name, 'Usuário removido') end`.as("actorName"),
          "audit_log.entity_table as entityTable",
          "audit_log.entity_id as entityId",
          "audit_log.action",
          "audit_log.changes",
        ])
        .where("audit_log.entity_id", "in", entityIds)
        .where("audit_log.entity_table", "in", [
          "opportunities",
          "proposals",
          "approvals",
          "presales_demand_cancellations",
        ])
        .orderBy("audit_log.created_at", "desc")
        .limit(1000)
        .execute();

      // nomes de etapa e de pessoa citados nos marcos (só os que aparecem; sem varrer a tabela toda)
      const stageIds = new Set<string>();
      const userIds = new Set<string>();
      for (const l of linhas) {
        const c = l.changes as {
          old?: Record<string, unknown> | null;
          new?: Record<string, unknown> | null;
        };
        for (const lado of [c?.old, c?.new]) {
          if (!lado) continue;
          if (typeof lado.stage_id === "string") stageIds.add(lado.stage_id);
          for (const k of ["owner_user_id", "presales_user_id"])
            if (typeof lado[k] === "string") userIds.add(lado[k] as string);
        }
      }
      const etapas = stageIds.size
        ? await trx
            .selectFrom("stages")
            .select(["id", "name"])
            .where("id", "in", [...stageIds])
            .execute()
        : [];
      const pessoas = userIds.size
        ? await trx
            .selectFrom("users")
            .select(["id", "name"])
            .where("id", "in", [...userIds])
            .execute()
        : [];
      const etapaPorId = new Map(etapas.map((e) => [e.id, e.name]));
      const pessoaPorId = new Map(pessoas.map((u) => [u.id, u.name]));
      const pedidoPorId = new Map(
        cancelamentos.map((c) => [c.id, { motivo: c.justification, nota: c.nota }]),
      );
      const items = marcosDoNegocio(linhas, {
        cancelamento: (id) => pedidoPorId.get(id),
        stageName: (id) => (id ? (etapaPorId.get(id) ?? "etapa removida") : null),
        userName: (id) => (id ? (pessoaPorId.get(id) ?? null) : null),
      });
      return { items };
    });
  }

  // ─── F6 do doc 16 (D13 / ADR 0014 §2.10): a fila de oportunidades SEM DONO ───────────────────
  //
  // ## Por que ela não é `list()` com um filtro
  //
  // Porque o recorte de visibilidade de `list()` a esvaziaria justamente para quem tem de
  // trabalhá-la. O gestor comercial vê `owner_user_id in (equipe dele)`, e uma oportunidade sem
  // dono tem `owner_user_id is null` — ela não está em equipe nenhuma, por definição. Um
  // `?unassigned=true` em cima daquela consulta devolveria uma lista vazia ao gerente, e o defeito
  // pareceria "não chegou nada" em vez de "o filtro exclui exatamente o que ele procura".
  //
  // ## Quem vê
  //
  // Quem pode ATRIBUIR: administrador da organização, executivo comercial e gestor comercial. Uma
  // fila que existe para alguém adotar o que o pré-vendas criou não tem uso para quem não pode
  // adotar, e mostrá-la ao pré-vendas ou ao visualizador daria a eles a carteira inteira da
  // organização sem o recorte que os perfis deles têm no resto do produto.

  private perfilPodeAtribuir(viewer: ViewerScope): boolean {
    return perfilComercialUsaFilaDeDono(viewer.role, viewer.profileSlug);
  }

  /**
   * CMCRM-Q3 (dono, 28/11/2026): o lote `atribuir_responsavel` do analytics exige o MESMO perfil da
   * fila. Reaproveita `perfilPodeAtribuir` em vez de duplicar a regra.
   */
  async assertViewerPodeAtribuir(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      if (!this.perfilPodeAtribuir(viewer)) {
        throw new ForbiddenException(
          "somente administrador, executivo, gestor ou diretor comercial atribui responsável em lote",
        );
      }
    });
  }

  /**
   * CRM-L3 (item 2): a fila "Sem dono" como LEITURA de quem pode atribuir, `[]` para os demais (nunca
   * 403). Existe para o relatório de qualidade dos dados: o recorte de `list()` do Gestor (a equipe que
   * ele gerencia) EXCLUI, por definição, a oportunidade sem dono — ela não está em equipe nenhuma —,
   * então o problema "Oportunidade sem responsável" nunca aparecia para quem justamente atribui.
   */
  async listUnassignedIfAllowed(tenantContext: TenantContext, viewerEmail: string) {
    const pode = await withTenant(this.db, tenantContext, async (trx) =>
      this.perfilPodeAtribuir(await this.resolveViewer(trx, viewerEmail)),
    );
    return pode ? this.listUnassigned(tenantContext, viewerEmail) : [];
  }

  async listUnassigned(
    tenantContext: TenantContext,
    viewerEmail: string,
    verticalId?: string,
    subverticalId?: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      if (!this.perfilPodeAtribuir(viewer)) {
        throw new ForbiddenException(
          "somente administrador, executivo, gestor ou diretor comercial acessa a fila de oportunidades sem responsável",
        );
      }
      const trocaDono = perfilComercialPodeTrocarDono(viewer.role, viewer.profileSlug);
      const recorteDoGestor =
        trocaDono && viewer.role !== "org_admin" && viewer.profileSlug === "gestor-comercial"
          ? await this.resolveScopeCondition(trx, viewer)
          : null;
      return (
        trx
          .selectFrom("opportunities")
          .innerJoin("companies", "companies.id", "opportunities.company_id")
          .innerJoin("stages", "stages.id", "opportunities.stage_id")
          .leftJoin("users as owner", "owner.id", "opportunities.owner_user_id")
          .leftJoin("users as presales", "presales.id", "opportunities.presales_user_id")
          .select([...DETAIL_COLUMNS, "owner.status as ownerStatus"])
          .where((eb) =>
            eb.or([
              eb("opportunities.owner_user_id", "is", null),
              // CRM-L13: dono INATIVO = sem dono de fato; só entra para quem troca dono, e o Gestor
              // só vê as da equipe dele (mesmo recorte de `list()`).
              ...(trocaDono
                ? [
                    eb.and([
                      eb("owner.status", "<>", "ativo"),
                      ...(recorteDoGestor ? [recorteDoGestor] : []),
                    ]),
                  ]
                : []),
            ]),
          )
          .where("opportunities.deleted_at", "is", null)
          // Só as ABERTAS: uma oportunidade perdida sem dono não espera adoção nenhuma, e enchê-la
          // na fila faria a fila crescer para sempre sem que ninguém pudesse esvaziá-la.
          .where("opportunities.status", "=", "aberta")
          .$if(Boolean(verticalId), (qb) => qb.where(filtroDeVertical("vertical_id", verticalId!)))
          .$if(Boolean(subverticalId), (qb) =>
            qb.where(filtroDeVertical("subvertical_id", subverticalId!)),
          )
          .orderBy("opportunities.created_at", "desc")
          .limit(500)
          .execute()
      );
    });
  }

  /**
   * Adotar da fila (dono nulo) ou TROCAR o dono (CRM-L13, decisão do dono: "troca de dono pela
   * gestora" é defeito). O dono atual pode estar inativo — é o caso que não tinha saída.
   *
   * Não é `update()` com `ownerUserId`: aquele caminho aplica o recorte de visibilidade da
   * listagem e recusaria, com 404, a oportunidade que a fila mostra. Um caminho que ignora o
   * recorte precisa dizer em voz alta que o ignora, e quem pode usá-lo:
   * - dono nulo: Administrador, Executivo, Gestor e Diretor (como sempre; Diretor entra no L13);
   * - dono existente: Administrador, Gestor e Diretor. Gestor só nas oportunidades da equipe que
   *   gerencia (o mesmo `resolveScopeCondition` de `list()`, 404 fora dele). Executivo só a
   *   própria (403 na de outro). Os demais perfis nem chegam aqui (403).
   * - destino: usuário ATIVO com perfil comercial (`perfilComercialPodeSerDono`, a regra do
   *   seletor "Atribuir a"), 422 caso contrário.
   *
   * A corrida entre duas pessoas é resolvida pelo `where` do próprio UPDATE, que compara o dono
   * lido: quem chega depois não altera linha nenhuma e recebe 409, em vez de sobrescrever calado.
   * O UPDATE cai no gatilho de auditoria de `opportunities` (0154), com o dono antigo e o novo.
   */
  async assignOwner(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
    ownerUserId: string,
  ) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const viewer = await this.resolveViewer(trx, viewerEmail);
      if (!this.perfilPodeAtribuir(viewer)) {
        throw new ForbiddenException(
          "somente administrador, executivo, gestor ou diretor comercial atribui responsável de oportunidade",
        );
      }

      // CMCRM-Q2: destino ativo desta organização (leitura com RLS: usuário de outro tenant não
      // aparece; a FK do Postgres ignora RLS). Mesma regra de `create`/`update`.
      await assertOwnerAssignable(trx, ownerUserId);
      const destino = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.role", "permission_profiles.slug as profileSlug"])
        .where("users.id", "=", ownerUserId)
        .executeTakeFirstOrThrow();
      if (!perfilComercialPodeSerDono(destino.role, destino.profileSlug)) {
        throw new UnprocessableEntityException(
          "o responsável precisa ter perfil comercial (Executivo, Gestor ou Diretor Comercial)",
        );
      }

      const existente = await trx
        .selectFrom("opportunities")
        .select(["id", "name", "owner_user_id as ownerUserId"])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .executeTakeFirst();
      if (!existente) throw new NotFoundException("oportunidade não encontrada");

      if (existente.ownerUserId !== null) {
        const podeTrocar = perfilComercialPodeTrocarDono(viewer.role, viewer.profileSlug);
        const ehExecutivoNaPropria =
          viewer.profileSlug === "executivo-comercial" && existente.ownerUserId === viewer.userId;
        if (!podeTrocar && !ehExecutivoNaPropria) {
          throw new ForbiddenException(
            "somente administrador, gestor ou diretor comercial troca o responsável de uma oportunidade que já tem responsável",
          );
        }
        if (viewer.role !== "org_admin" && viewer.profileSlug === "gestor-comercial") {
          const recorte = await this.resolveScopeCondition(trx, viewer);
          if (recorte) {
            const visivel = await trx
              .selectFrom("opportunities")
              .select("id")
              .where("id", "=", id)
              .where(recorte)
              .executeTakeFirst();
            if (!visivel) throw new NotFoundException("oportunidade não encontrada");
          }
        }
        if (existente.ownerUserId === ownerUserId) {
          throw new ConflictException("esta oportunidade já é deste responsável");
        }
      }

      const atualizadas = await trx
        .updateTable("opportunities")
        .set({ owner_user_id: ownerUserId })
        .where("id", "=", id)
        .where((eb) =>
          existente.ownerUserId === null
            ? eb("owner_user_id", "is", null)
            : eb("owner_user_id", "=", existente.ownerUserId),
        )
        .executeTakeFirst();
      if (Number(atualizadas.numUpdatedRows ?? 0) === 0) {
        throw new ConflictException("o responsável desta oportunidade mudou; recarregue a lista");
      }
      // CRM-VIDEO3: a empresa sem responsável acompanha; empresa com dono não muda (mesma transação).
      await empresaAcompanhaDono(trx, [(await this.companyIdDe(trx, id))!], ownerUserId);
      await this.avisarTrocaDeDono(trx, tenantContext.organizationId, {
        opportunityId: id,
        nome: existente.name,
        anterior: existente.ownerUserId,
        novo: ownerUserId,
      });

      return this.selectDetail(trx, id).executeTakeFirstOrThrow();
    });
  }

  /** Aviso no sino a quem passa a cuidar e a quem deixa de cuidar, na mesma transação da troca. */
  private async avisarTrocaDeDono(
    trx: Transaction<Database>,
    organizationId: string,
    troca: { opportunityId: string; nome: string; anterior: string | null; novo: string },
  ): Promise<void> {
    const ids = [troca.novo, ...(troca.anterior ? [troca.anterior] : [])];
    const nomes = new Map(
      (await trx.selectFrom("users").select(["id", "name"]).where("id", "in", ids).execute()).map(
        (u) => [u.id, u.name],
      ),
    );
    const aviso = (userId: string, title: string, body: string) => ({
      organization_id: organizationId,
      user_id: userId,
      kind: "oportunidade_responsavel",
      title,
      body,
      route: `/app/opportunities/${troca.opportunityId}`,
      source_table: "opportunities",
      source_id: troca.opportunityId,
    });
    const novoNome = nomes.get(troca.novo) ?? "outra pessoa";
    await trx
      .insertInto("notifications")
      .values([
        aviso(
          troca.novo,
          `Você é o novo responsável: ${troca.nome}`,
          "Confira a próxima ação e o prazo de fechamento.",
        ),
        ...(troca.anterior
          ? [aviso(troca.anterior, `Responsável trocado: ${troca.nome}`, `Agora é de ${novoNome}.`)]
          : []),
      ])
      .execute();
  }

  private async companyIdDe(trx: Transaction<Database>, id: string): Promise<string | undefined> {
    const r = await trx
      .selectFrom("opportunities")
      .select("company_id as companyId")
      .where("id", "=", id)
      .executeTakeFirst();
    return r?.companyId;
  }

  /**
   * `DELETE /opportunities/:id` (D-EXCLUIR-OPORTUNIDADE, decisão do dono, 08/11/2026) —
   * exclusão LÓGICA, nunca `DELETE` físico: a linha permanece no banco com `deleted_at`
   * preenchido (migration 0105) e some de toda leitura (`list`, `listClosed`,
   * `listStageTransitions`, `listUnassigned`, `findById`, `listSlaEvents` — todas já
   * filtram `deleted_at is null`). `OrgAdminGuard` no controller é a fronteira de permissão
   * (mesmo padrão de `PipelinesController`, Fase 22) — só o Administrador da Organização
   * chega aqui, então não há recorte de escopo a aplicar (`resolveScopeCondition` de
   * `org_admin` já é `null`, sempre viu a organização inteira).
   *
   * Ganha/perdida não se desfazem: só `status = 'aberta'` pode ser excluída. Auditoria não é
   * um campo novo — o `UPDATE` cai no trigger genérico `audit_opportunities` (migration
   * 0013), que já grava o `old`/`new` completo em `audit_log` para toda escrita nesta tabela.
   */
  async remove(tenantContext: TenantContext, id: string): Promise<void> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("opportunities")
        .select(["status"])
        .where("id", "=", id)
        .where("deleted_at", "is", null)
        .forUpdate()
        .executeTakeFirst();
      if (!existing) throw new NotFoundException("oportunidade não encontrada");
      if (existing.status !== "aberta") {
        throw new BadRequestException(
          "só oportunidades abertas podem ser excluídas — ganha/perdida não se desfazem",
        );
      }
      await trx
        .updateTable("opportunities")
        .set({ deleted_at: new Date().toISOString() })
        .where("id", "=", id)
        .execute();
    });
  }
}
