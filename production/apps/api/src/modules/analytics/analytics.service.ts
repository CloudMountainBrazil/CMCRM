import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { diaDaOrganizacao, fimDoPeriodo, inicioDoPeriodo, mesNoFuso, type TenantContext } from "db";
import { toDateOnly } from "../../common/date-only.js";
import { TREND_WINDOW_DAYS } from "../../common/trend-window.js";
import { CommunicationsService } from "../communications/communications.service.js";
import { CompaniesService } from "../companies/companies.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { MeetingsService } from "../meetings/meetings.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { opportunityOriginLabel } from "../opportunities/dto/opportunity-origins.js";
import { PeopleService } from "../people/people.service.js";
import {
  buildPipelineFunnel,
  type PipelineFunnelStageDto,
} from "../pipelines/pipeline-funnel.util.js";
import { PipelinesService } from "../pipelines/pipelines.service.js";
import { SalesTargetsService } from "../sales-targets/sales-targets.service.js";
import { findMetric, METRIC_CATALOG } from "../sales-targets/metric-catalog.js";
import {
  evaluateTarget,
  measureMetric,
  summarizeCascade,
  type MeasurementData,
} from "./target-measurement.js";
import { countTrend, notaDaSerie } from "./registry-summary.js";
import { HealthSeriesService } from "../shared/health-series.service.js";
import { computeStageAnalytics, type StageTransitionLike } from "./stage-analytics.js";
import { avaliarAbertas, contarEmRisco, STALE_STAGE_DAYS } from "./risk-assessment.js";
import {
  QUALITY_ISSUE_CATALOG,
  SEVERITY_ORDER,
  type QualityIssueKind,
  type RiskSeverity,
} from "./risk-assessment.js";
import { isIrregularRegistration } from "../enrichment/enrichment-fields.js";
import { TasksService } from "../tasks/tasks.service.js";
import { UsersTeamsService } from "../users-teams/users-teams.service.js";
import { CustomFieldValuesService } from "../custom-fields/custom-field-values.service.js";
import { moedaDe, somaNaMoedaBase, totaisPorMoeda, valorNaMoedaBase } from "../shared/moeda.js";

/**
 * Mora em `common/date-only.ts` desde o doc 21 Fase 2 — `HealthSeriesService` precisa dela e
 * importá-la daqui fecharia um ciclo de import ESM. Reexportada para quem já a importava deste
 * módulo (`today-overview.service.ts` e os testes).
 */
export { toDateOnly };

/** Espelha o teto de `OpportunitiesService.list()` — ver o achado B6 em `pipelineManagement`. */
const OPPORTUNITY_LIST_LIMIT = 500;

export type OpportunityRiskLevel = "alto" | "atencao" | "baixo";

interface OpportunityLike {
  risks: string[] | null;
  nextAction: string | null;
}

export interface DistributionSliceDto {
  key: string;
  label: string;
  value: number;
}

/**
 * Mesma heurística de `a tela navegável de validação do Gate E/src/pages/reports/ReportsPage.tsx`
 * (`opportunityRiskLevel`), portada tal qual (doc 10 §3 Fase 11): `risks` explícito
 * (doc 05 §6.5/§6.6) e ausência de próxima ação contam como risco de fato.
 */
export function opportunityRiskLevel(opportunity: OpportunityLike): OpportunityRiskLevel {
  const riskCount = opportunity.risks?.length ?? 0;
  const noNextAction = !opportunity.nextAction;
  if (riskCount >= 2 || (riskCount >= 1 && noNextAction)) return "alto";
  if (riskCount >= 1 || noNextAction) return "atencao";
  return "baixo";
}

/**
 * Agrega valor (soma de `value`) de oportunidades abertas por uma dimensão qualquer
 * (estágio/origem/equipe/vendedor, Fase 10 doc 12 §3) — usado por `pipelineOverview()` para
 * alimentar `DistributionPieChart` (design-system) em várias telas sem endpoint novo por
 * dimensão. `keyOf`/`labelOf` recebem a MESMA oportunidade; quando `keyOf` retorna `null`
 * (dado real ausente, ex. `origin` nunca preenchido), tudo cai no bucket `fallbackLabel`
 * (chave fixa `"__sem_dado__"`) em vez de virar uma fatia "null" sem rótulo.
 */
function groupOpenValueBy<T extends { value: number | string; currency?: string | null }>(
  openOpportunities: T[],
  keyOf: (o: T) => string | null,
  labelOf: (o: T) => string,
  fallbackLabel: string,
): DistributionSliceDto[] {
  const buckets = new Map<string, DistributionSliceDto>();
  for (const opportunity of openOpportunities) {
    const rawKey = keyOf(opportunity);
    const key = rawKey ?? "__sem_dado__";
    const label = rawKey !== null ? labelOf(opportunity) : fallbackLabel;
    const existing = buckets.get(key);
    // CRM-FINAL4: o gráfico soma só a moeda de referência; outras moedas não entram na fatia.
    const value = valorNaMoedaBase(opportunity);
    if (existing) {
      existing.value += value;
    } else {
      buckets.set(key, { key, label, value });
    }
  }
  return [...buckets.values()].filter((slice) => slice.value > 0);
}

export interface WinRateBucketDto {
  key: string;
  label: string;
  won: number;
  lost: number;
  winRate: number;
}

/**
 * Mesma convenção de bucket "sem dado real vira rótulo explícito" de `groupOpenValueBy`
 * (Fase 11), aplicada a oportunidades FECHADAS (doc 12 §3 Fase 18, Grupo 1 "Métricas de
 * fechamento") — usada para win rate por vendedor/origem.
 */
function groupWinRate<T>(
  closedOpportunities: T[],
  stageTypeOf: (o: T) => string,
  keyOf: (o: T) => string | null,
  labelOf: (o: T) => string,
  fallbackLabel: string,
): WinRateBucketDto[] {
  const buckets = new Map<string, WinRateBucketDto>();
  for (const opportunity of closedOpportunities) {
    const rawKey = keyOf(opportunity);
    const key = rawKey ?? "__sem_dado__";
    const label = rawKey !== null ? labelOf(opportunity) : fallbackLabel;
    const bucket = buckets.get(key) ?? { key, label, won: 0, lost: 0, winRate: 0 };
    const stageType = stageTypeOf(opportunity);
    if (stageType === "ganha") bucket.won += 1;
    else if (stageType === "perdida") bucket.lost += 1;
    buckets.set(key, bucket);
  }
  return [...buckets.values()]
    .map((bucket) => ({
      ...bucket,
      winRate: bucket.won + bucket.lost > 0 ? bucket.won / (bucket.won + bucket.lost) : 0,
    }))
    .sort((a, b) => b.won + b.lost - (a.won + a.lost));
}

/** 0174: desativada continua nos relatórios, marcada. */
function rotuloDoCatalogo(nome: string | null, ativa: boolean | null): string {
  return ativa === false ? `${nome ?? "—"} (desativada)` : (nome ?? "—");
}

/**
 * Dono dos 3 agregados reais de `GET /analytics/*` (doc 10 §3 Fase 11) — nenhuma tabela
 * própria, só leitura agregada. Reaproveita o `list()` público de cada módulo dono
 * (`OpportunitiesService`/`LeadsService`/`TasksService`/`CompaniesService`/`PeopleService`)
 * em vez de reimplementar o filtro de escopo por perfil (Gestor: equipe; Pré-vendas:
 * vinculadas) dentro deste módulo — decisão registrada no relatório desta fase: os métodos
 * privados `resolveScopeCondition()`/`resolveViewer()` de cada service não são reaproveitáveis
 * como estão (privados, presos à própria query builder do módulo dono), então este serviço
 * chama o método público `list()` de cada um (aceitável no volume atual de dado de teste),
 * nunca um SELECT direto nas tabelas de outro módulo.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(CompaniesService) private readonly companies: CompaniesService,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(UsersTeamsService) private readonly usersTeams: UsersTeamsService,
    @Inject(PipelinesService) private readonly pipelines: PipelinesService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(CommunicationsService) private readonly communications: CommunicationsService,
    @Inject(SalesTargetsService) private readonly salesTargets: SalesTargetsService,
    @Inject(HealthSeriesService) private readonly healthSeries: HealthSeriesService,
    @Inject(CustomFieldValuesService) private readonly customFieldValues: CustomFieldValuesService,
  ) {}

  async pipelineOverview(tenantContext: TenantContext, viewerEmail: string) {
    const [allOpportunities, allTasks, allCompanies, allPipelines, allUsers, transitions] =
      await Promise.all([
        this.opportunities.list(tenantContext, viewerEmail),
        this.tasks.list(tenantContext, viewerEmail, {}),
        this.companies.list(tenantContext, undefined, undefined, viewerEmail),
        this.pipelines.list(tenantContext),
        this.usersTeams.listUsers(tenantContext),
        this.opportunities.listStageTransitions(tenantContext, viewerEmail),
      ]);
    const defaultPipeline = allPipelines.find((p) => p.isDefault) ?? allPipelines[0];
    const funnel: PipelineFunnelStageDto[] = defaultPipeline
      ? buildPipelineFunnel(allOpportunities, defaultPipeline.stages)
      : [];

    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");
    // CRM-FINAL4: nunca soma moedas diferentes; o total vem por moeda e o campo numérico é só BRL.
    const openPipelineValue = somaNaMoedaBase(openOpportunities);
    const wonOpportunities = allOpportunities.filter((o) => o.stageType === "ganha");
    const wonValue = somaNaMoedaBase(wonOpportunities);
    const riskyOpportunitiesCount = contarEmRisco(
      openOpportunities,
      transitions,
      new Date(),
      diaDaOrganizacao(await this.opportunities.fusoDaOrganizacao(tenantContext)),
    );

    // Comparado com `new Date()` real no momento da chamada (nunca uma data fixa de fixture —
    // achado de placeholder do protótipo, não repetido em produção, doc 10 §3 desta fase).
    const overdueTasksCount = allTasks.filter((t) => t.overdue).length;

    // Fase 10 (doc 12 §3): 4 distribuições reais para `DistributionPieChart` (design-system),
    // todas derivadas do MESMO `openOpportunities` já calculado acima (nenhum SELECT novo) —
    // decisão do proprietário do produto: as 4 telas candidatas (por estágio/origem/equipe/
    // vendedor) entram como dimensões selecionáveis de um único componente reaproveitável, não
    // 4 gráficos fixos separados.
    const teamNameByUserId = new Map(allUsers.map((u) => [u.id, u.teamName]));

    const distributionByStage = groupOpenValueBy(
      openOpportunities,
      (o) => o.stageId,
      (o) => o.stageName,
      "Sem estágio",
    );
    const distributionByOrigin = groupOpenValueBy(
      openOpportunities,
      (o) => (o.origin && o.origin.trim().length > 0 ? o.origin.trim() : null),
      // CMCRM-014: rótulo pt-BR por slug (lista fechada desde a migration 0103), não mais o
      // valor bruto — ver `opportunityOriginLabel`.
      (o) => opportunityOriginLabel(o.origin) ?? o.origin!.trim(),
      "Não informado",
    );
    const distributionBySeller = groupOpenValueBy(
      openOpportunities,
      (o) => o.ownerUserId,
      (o) => o.ownerName ?? "—",
      "Sem responsável",
    );
    const distributionByTeam = groupOpenValueBy(
      openOpportunities,
      (o) => (o.ownerUserId ? (teamNameByUserId.get(o.ownerUserId) ?? null) : null),
      (o) => teamNameByUserId.get(o.ownerUserId!) ?? "Sem equipe",
      "Sem equipe",
    );

    // 0174: "Sem vertical" é fatia explícita, para a soma bater com o total.
    const distributionByVertical = groupOpenValueBy(
      openOpportunities,
      (o) => o.verticalId,
      (o) => rotuloDoCatalogo(o.verticalName, o.verticalActive),
      "Sem vertical",
    );
    const distributionBySubvertical = groupOpenValueBy(
      openOpportunities,
      (o) => o.subverticalId,
      (o) => `${o.verticalName} › ${rotuloDoCatalogo(o.subverticalName, o.subverticalActive)}`,
      "Sem subvertical",
    );

    return {
      openPipelineValue,
      openPipelineValueByCurrency: totaisPorMoeda(openOpportunities),
      wonValue,
      wonValueByCurrency: totaisPorMoeda(wonOpportunities),
      riskyOpportunitiesCount,
      overdueTasksCount,
      companiesCount: allCompanies.length,
      openOpportunitiesCount: openOpportunities.length,
      funnel,
      // O funil é de um só; os totais acima somam todos. A tela precisa do nome para dizer isso.
      funnelPipelineName: allPipelines.length > 1 ? (defaultPipeline?.name ?? null) : null,
      distributionByStage,
      distributionByOrigin,
      distributionBySeller,
      distributionByTeam,
      distributionByVertical,
      distributionBySubvertical,
    };
  }

  /**
   * U-CRMB-22 FECHO (CMCRM-050, agregação de relatório por campo personalizado, dono
   * 09/11/2026, QA F3 sessão final). Único ponto do produto que agrupa `openOpportunities` por
   * `custom:<field_definition_id>` — reaproveita o MESMO `openOpportunities` que
   * `pipelineOverview()` já calcula (via `OpportunitiesService.list()`, já escopado por
   * `viewerEmail`) e o MESMO `groupOpenValueBy` das 4 distribuições nativas, nunca um SELECT
   * novo direto em `opportunities`/`custom_field_values` aqui. A validação de que
   * `fieldDefinitionId` pertence a esta organização, é do `entityType` 'opportunity' e está
   * ATIVO (não soft-deleted) mora em `CustomFieldValuesService.loadActiveValueLabelsForEntities`
   * — dona de `custom_field_values`/`custom_field_definitions`, nunca duplicada aqui; recusa
   * (400) um id de outra organização, nunca devolve distribuição vazia (oráculo de
   * existência cross-tenant, mesmo cuidado de `resolveCustomFieldListFilterIds`).
   *
   * Decisão de escopo (não lacuna): só `pipeline_value` — as outras métricas (`win_rate`,
   * `sales_cycle_days` etc.) agregam por contagem/taxa de oportunidades FECHADAS, não por soma
   * de valor aberto, e não têm o mesmo encaixe natural de "distribuição de valor por bucket"
   * que as 4 dimensões nativas já usam. Ver `report-definitions.service.ts#validate`.
   */
  async distributionByCustomField(
    tenantContext: TenantContext,
    viewerEmail: string,
    fieldDefinitionId: string,
  ): Promise<DistributionSliceDto[]> {
    const openOpportunities = (await this.opportunities.list(tenantContext, viewerEmail)).filter(
      (o) => o.status === "aberta",
    );
    const labelByEntityId = await this.customFieldValues.loadActiveValueLabelsForEntities(
      tenantContext,
      "opportunity",
      fieldDefinitionId,
      openOpportunities.map((o) => o.id),
    );
    return groupOpenValueBy(
      openOpportunities,
      (o) => labelByEntityId.get(o.id) ?? null,
      (o) => labelByEntityId.get(o.id)!,
      "Sem valor",
    );
  }

  /**
   * "Pipeline em risco" (doc 14 §2 Fase 5 escopo 5, D23) — **enriquecido**.
   *
   * Antes: nível `alto`/`atencao` a partir de dois sinais, sem impacto, sem responsável, sem
   * ação. O item de menu apontava para `/app/reports` sem selecionar a aba, então na prática
   * "não tinha nada" (o conteúdo existia e ninguém chegava nele).
   *
   * Agora cada linha carrega severidade em 4 níveis com os fatores que a produziram, o valor
   * financeiro em risco, o responsável (ou a ausência dele, que é um fator por si só), há
   * quantos dias está parada na etapa — dado real de `opportunity_stage_history` — e a ação
   * sugerida. `riskLevel` continua saindo junto, com a mesma heurística de antes, para não
   * quebrar quem já consome.
   */
  async pipelineRisk(
    tenantContext: TenantContext,
    viewerEmail: string,
    teamId?: string,
    severity?: string,
  ) {
    const [allOpportunities, transitions, fuso] = await Promise.all([
      this.opportunities.list(tenantContext, viewerEmail),
      this.opportunities.listStageTransitions(tenantContext, viewerEmail),
      this.opportunities.fusoDaOrganizacao(tenantContext),
    ]);
    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");
    const now = new Date();

    let ownerTeamById: Map<string, string | null> | undefined;
    if (teamId) {
      const users = await this.usersTeams.listUsers(tenantContext);
      ownerTeamById = new Map(users.map((u) => [u.id, u.teamId]));
    }

    const doRecorte = openOpportunities.filter(
      (o) => !teamId || (o.ownerUserId ? ownerTeamById?.get(o.ownerUserId) === teamId : false),
    );
    const items = avaliarAbertas(doRecorte, transitions, now, diaDaOrganizacao(fuso, now))
      .map(({ oportunidade: o, daysInStage, avaliacao: assessment }) => {
        return {
          id: o.id,
          name: o.name,
          value: Number(o.value),
          currency: moedaDe(o),
          companyId: o.companyId,
          companyName: o.companyName,
          stageName: o.stageName,
          ownerUserId: o.ownerUserId,
          ownerName: o.ownerName,
          expectedCloseDate: o.expectedCloseDate,
          daysInStage: daysInStage === null ? null : Math.floor(daysInStage),
          severity: assessment.severity,
          score: assessment.score,
          factors: assessment.factors,
          // Heurística original preservada (Fase 11 do doc 10) — quem já consumia continua lendo.
          riskLevel: opportunityRiskLevel({ risks: o.risks, nextAction: o.nextAction }),
          reasons: assessment.factors.map((f) => f.label),
        };
      })
      .filter((o) => o.severity !== "baixo")
      .filter((o) => !severity || o.severity === severity)
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.value - a.value);

    const valueAtRiskBySeverity: Record<string, number> = {};
    for (const item of items) {
      valueAtRiskBySeverity[item.severity] =
        (valueAtRiskBySeverity[item.severity] ?? 0) + valorNaMoedaBase(item);
    }

    return {
      items,
      totalValueAtRisk: somaNaMoedaBase(items),
      totalValueAtRiskByCurrency: totaisPorMoeda(items),
      valueAtRiskBySeverity,
      countsBySeverity: items.reduce<Record<string, number>>((acc, o) => {
        acc[o.severity] = (acc[o.severity] ?? 0) + 1;
        return acc;
      }, {}),
      historyAvailable: transitions.length > 0,
    };
  }

  /**
   * "Qualidade dos dados" (doc 14 §2 Fase 5 escopo 5, D23) — **enriquecido**.
   *
   * A versão anterior devolvia quatro listas cruas de ids e nomes. O §2 pede severidade,
   * impacto financeiro, responsável, ação em lote e evolução no tempo. Cada problema agora é
   * um item tipado do `QUALITY_ISSUE_CATALOG`, com o valor real em risco quando existe (uma
   * oportunidade sem responsável carrega o valor dela; uma pessoa sem telefone não carrega
   * valor nenhum, e dizer o contrário seria inventar impacto).
   *
   * **Dois sinais vieram da Fase 4** e são usados como ela pediu (§2 Fase 5, ajuste 1), lendo
   * a coluna escalar em vez de recalcular: `registration_status` (CNPJ irregular — severidade
   * alta, é o caso mais claro de impacto financeiro direto: não se fatura contra CNPJ baixado)
   * e `enriched_at` (empresa nunca enriquecida).
   */
  async dataQuality(tenantContext: TenantContext, viewerEmail: string, kind?: string) {
    const [allOpportunities, allPeople, allLeads, allCompanies, unassignedQueue] =
      await Promise.all([
        this.opportunities.list(tenantContext, viewerEmail),
        this.people.list(
          tenantContext,
          undefined,
          undefined,
          false,
          undefined,
          undefined,
          viewerEmail,
        ),
        this.leads.list(tenantContext, viewerEmail),
        this.companies.list(tenantContext, undefined, undefined, viewerEmail),
        // CRM-L3 (item 2): quem atribui (Administrador, Executivo, Gestor) enxerga também as sem dono,
        // que o recorte de `list()` do Gestor deixa de fora; os demais perfis recebem `[]`.
        this.opportunities.listUnassignedIfAllowed(tenantContext, viewerEmail),
      ]);

    interface QualityItem {
      kind: QualityIssueKind;
      entityId: string;
      entityLabel: string;
      contextLabel: string | null;
      ownerUserId: string | null;
      ownerName: string | null;
      severity: RiskSeverity;
      financialImpact: number | null;
    }
    const items: QualityItem[] = [];
    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");

    const push = (kindKey: QualityIssueKind, item: Omit<QualityItem, "kind" | "severity">) => {
      items.push({ ...item, kind: kindKey, severity: QUALITY_ISSUE_CATALOG[kindKey].severity });
    };

    for (const o of openOpportunities) {
      const base = {
        entityId: o.id,
        entityLabel: o.name,
        contextLabel: o.companyName,
        ownerUserId: o.ownerUserId,
        ownerName: o.ownerName,
        financialImpact: valorNaMoedaBase(o),
      };
      if (!o.nextAction) push("oportunidade_sem_proxima_acao", base);
      if (!o.ownerUserId) push("oportunidade_sem_responsavel", base);
      if (!o.expectedCloseDate) push("oportunidade_sem_data_fechamento", base);
    }

    // Sem dono e fora do recorte de `list()` (Gestor): entram só como "sem responsável" — os demais
    // sinais (próxima ação, data) continuam sendo do que o perfil já enxerga.
    const jaVistas = new Set(allOpportunities.map((o) => o.id));
    for (const o of unassignedQueue) {
      if (jaVistas.has(o.id)) continue;
      push("oportunidade_sem_responsavel", {
        entityId: o.id,
        entityLabel: o.name,
        contextLabel: o.companyName,
        ownerUserId: null,
        ownerName: null,
        financialImpact: valorNaMoedaBase(o),
      });
    }

    for (const c of allCompanies) {
      const openValue = openOpportunities
        .filter((o) => o.companyId === c.id)
        .reduce((sum, o) => sum + valorNaMoedaBase(o), 0);
      const base = {
        entityId: c.id,
        entityLabel: c.name,
        contextLabel: c.economicGroupName ?? null,
        ownerUserId: c.ownerUserId,
        ownerName: c.ownerName,
        financialImpact: openValue > 0 ? openValue : null,
      };
      if (isIrregularRegistration(c.registrationStatus)) push("empresa_cnpj_irregular", base);
      if (!c.economicGroupId) push("empresa_sem_grupo", base);
      if (!c.enrichedAt) push("empresa_sem_enriquecimento", base);
    }

    for (const p of allPeople) {
      if (p.phones && p.phones.length > 0) continue;
      push("pessoa_sem_telefone", {
        entityId: p.id,
        entityLabel: p.name,
        contextLabel: null,
        ownerUserId: null,
        ownerName: null,
        financialImpact: null,
      });
    }

    for (const l of allLeads) {
      if (!Array.isArray(l.ambiguousMatches) || (l.ambiguousMatches as unknown[]).length === 0)
        continue;
      push("lead_ambiguo", {
        entityId: l.id,
        entityLabel: l.contactName ?? l.channelHandle ?? "Lead sem nome",
        contextLabel: l.channelHandle ?? null,
        ownerUserId: null,
        ownerName: null,
        financialImpact: null,
      });
    }

    const filtered = kind ? items.filter((i) => i.kind === kind) : items;
    const groups = Object.values(QUALITY_ISSUE_CATALOG)
      .map((meta) => {
        const groupItems = filtered.filter((i) => i.kind === meta.kind);
        return {
          ...meta,
          count: groupItems.length,
          financialImpact: groupItems.reduce((sum, i) => sum + (i.financialImpact ?? 0), 0),
          items: groupItems
            .sort((a, b) => (b.financialImpact ?? 0) - (a.financialImpact ?? 0))
            .slice(0, 200),
        };
      })
      .filter((group) => group.count > 0)
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.count - a.count);

    // Compatibilidade: as quatro listas cruas que a tela anterior consumia continuam saindo.
    return {
      groups,
      totalIssues: filtered.length,
      /**
       * ⚠ Soma **com sobreposição deliberada**, e a tela precisa dizer isso: a mesma
       * oportunidade entra no impacto de "sem responsável" e no da empresa dela em "sem grupo
       * econômico". Na captura da crítica visual isso apareceu como "R$ 1,3M de impacto" numa
       * organização cujo pipeline aberto inteiro era R$ 1,09M — um número que ninguém consegue
       * interpretar. Deduplicar entre tipos diferentes de entidade não tem resposta certa
       * (empresa e oportunidade não são a mesma unidade), então o honesto é somar e rotular.
       */
      totalFinancialImpact: filtered.reduce((sum, i) => sum + (i.financialImpact ?? 0), 0),
      /** Valor real em risco sem dupla contagem: só oportunidades, cada uma contada uma vez. */
      distinctOpportunityImpact: [
        ...new Map(
          filtered
            .filter((i) => QUALITY_ISSUE_CATALOG[i.kind].entity === "opportunity")
            .map((i) => [i.entityId, i.financialImpact ?? 0]),
        ).values(),
      ].reduce((sum, value) => sum + value, 0),
      countsBySeverity: filtered.reduce<Record<string, number>>((acc, i) => {
        acc[i.severity] = (acc[i.severity] ?? 0) + 1;
        return acc;
      }, {}),
      opportunitiesWithoutNextAction: openOpportunities
        .filter((o) => !o.nextAction)
        .map((o) => ({ id: o.id, name: o.name, companyName: o.companyName })),
      peopleWithoutPhone: allPeople
        .filter((p) => !p.phones || p.phones.length === 0)
        .map((p) => ({ id: p.id, name: p.name })),
      ambiguousLeads: allLeads
        .filter(
          (l) => Array.isArray(l.ambiguousMatches) && (l.ambiguousMatches as unknown[]).length > 0,
        )
        .map((l) => ({ id: l.id, contactName: l.contactName, channelHandle: l.channelHandle })),
      companiesWithoutGroup: allCompanies
        .filter((c) => !c.economicGroupId)
        .map((c) => ({ id: c.id, name: c.name })),
    };
  }

  /**
   * Grupo 1 "Métricas de fechamento" (doc 12 §3 Fase 18): win rate (geral/vendedor/
   * origem), ciclo de vendas médio (dias, ganho vs. perdido) e motivo de perda agregado.
   * `periodStart`/`periodEnd` (opcionais, `YYYY-MM-DD`) filtram por `closedAt` real de
   * `OpportunitiesService.listClosed()` — sem eles, é o histórico completo ("geral").
   */
  async closingMetrics(
    tenantContext: TenantContext,
    viewerEmail: string,
    periodStart?: string,
    periodEnd?: string,
  ) {
    const allClosed = await this.opportunities.listClosed(tenantContext, viewerEmail);

    const fuso = await this.opportunities.fusoDaOrganizacao(tenantContext);
    const start = periodStart ? inicioDoPeriodo(periodStart, fuso) : null;
    const end = periodEnd ? fimDoPeriodo(periodEnd, fuso) : null;
    const closed = allClosed.filter((o) => {
      const closedAt = new Date(o.closedAt);
      if (start && closedAt < start) return false;
      if (end && closedAt > end) return false;
      return true;
    });

    const won = closed.filter((o) => o.stageType === "ganha");
    const lost = closed.filter((o) => o.stageType === "perdida");
    const winRate = won.length + lost.length > 0 ? won.length / (won.length + lost.length) : null;

    const cycleDaysOf = (o: (typeof closed)[number]) =>
      Math.max(0, new Date(o.closedAt).getTime() - new Date(o.createdAt).getTime()) / 86_400_000;
    const avgCycleDays = (list: typeof closed) =>
      list.length > 0 ? list.reduce((sum, o) => sum + cycleDaysOf(o), 0) / list.length : null;

    const lossReasons = new Map<string, number>();
    for (const o of lost) {
      // "Outro: explicação" conta como um motivo só; a explicação fica na ficha do negócio.
      const reason = o.outcomeReason?.trim().replace(/^outro\s*:.*/is, "Outro") || "Não informado";
      lossReasons.set(reason, (lossReasons.get(reason) ?? 0) + 1);
    }

    return {
      wonCount: won.length,
      lostCount: lost.length,
      winRate,
      avgCycleDaysWon: avgCycleDays(won),
      avgCycleDaysLost: avgCycleDays(lost),
      winRateBySeller: groupWinRate(
        closed,
        (o) => o.stageType,
        (o) => o.ownerUserId,
        (o) => o.ownerName ?? "—",
        "Sem responsável",
      ),
      winRateByOrigin: groupWinRate(
        closed,
        (o) => o.stageType,
        (o) => (o.origin && o.origin.trim().length > 0 ? o.origin.trim() : null),
        (o) => opportunityOriginLabel(o.origin) ?? o.origin!.trim(),
        "Não informado",
      ),
      winRateByVertical: groupWinRate(
        closed,
        (o) => o.stageType,
        (o) => o.verticalId,
        (o) => rotuloDoCatalogo(o.verticalName, o.verticalActive),
        "Sem vertical",
      ),
      winRateBySubvertical: groupWinRate(
        closed,
        (o) => o.stageType,
        (o) => o.subverticalId,
        (o) => `${o.verticalName} › ${rotuloDoCatalogo(o.subverticalName, o.subverticalActive)}`,
        "Sem subvertical",
      ),
      lossReasons: [...lossReasons.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  /**
   * Grupo 3 "Atividade por vendedor" (doc 12 §3 Fase 18): reuniões/tarefas concluídas/
   * comunicações num período — dado já real em `meetings`/`tasks`/`communications`, só
   * agregação nova. `periodStart`/`periodEnd` (`YYYY-MM-DD`) default ao mês corrente.
   */
  async sellerActivity(
    tenantContext: TenantContext,
    viewerEmail: string,
    periodStart?: string,
    periodEnd?: string,
  ) {
    const fuso = await this.opportunities.fusoDaOrganizacao(tenantContext);
    const mesCorrente = mesNoFuso(new Date(), fuso);
    const start = inicioDoPeriodo(periodStart ?? mesCorrente.primeiroDia, fuso);
    const end = fimDoPeriodo(periodEnd ?? mesCorrente.ultimoDia, fuso);
    const inPeriod = (value: Date | string | null) =>
      value !== null && new Date(value) >= start && new Date(value) <= end;

    const [allMeetings, allTasks, allCommunications, allUsers] = await Promise.all([
      this.meetings.list(tenantContext, viewerEmail, {}),
      this.tasks.list(tenantContext, viewerEmail, {}),
      this.communications.list(tenantContext, viewerEmail, {}),
      this.usersTeams.listUsers(tenantContext),
    ]);

    const meetingsBySeller = new Map<string, number>();
    for (const m of allMeetings) {
      if (!m.createdByUserId || !inPeriod(m.scheduledAt)) continue;
      meetingsBySeller.set(m.createdByUserId, (meetingsBySeller.get(m.createdByUserId) ?? 0) + 1);
    }

    const tasksBySeller = new Map<string, number>();
    for (const t of allTasks) {
      if (!t.assigneeUserId || t.status !== "concluida" || !inPeriod(t.completedAt)) continue;
      tasksBySeller.set(t.assigneeUserId, (tasksBySeller.get(t.assigneeUserId) ?? 0) + 1);
    }

    const communicationsBySeller = new Map<string, number>();
    for (const c of allCommunications) {
      if (!c.assigneeUserId || !inPeriod(c.createdAt)) continue;
      communicationsBySeller.set(
        c.assigneeUserId,
        (communicationsBySeller.get(c.assigneeUserId) ?? 0) + 1,
      );
    }

    const sellerIds = new Set([
      ...meetingsBySeller.keys(),
      ...tasksBySeller.keys(),
      ...communicationsBySeller.keys(),
    ]);
    const nameById = new Map(allUsers.map((u) => [u.id, u.name]));

    return [...sellerIds]
      .map((sellerId) => ({
        sellerId,
        sellerName: nameById.get(sellerId) ?? "—",
        meetingsCount: meetingsBySeller.get(sellerId) ?? 0,
        tasksCompletedCount: tasksBySeller.get(sellerId) ?? 0,
        communicationsCount: communicationsBySeller.get(sellerId) ?? 0,
      }))
      .sort(
        (a, b) =>
          b.meetingsCount +
          b.tasksCompletedCount +
          b.communicationsCount -
          (a.meetingsCount + a.tasksCompletedCount + a.communicationsCount),
      );
  }

  /**
   * Grupo 4 "Origem de lead → performance" (doc 12 §3 Fase 18): taxa de conversão e
   * receita ganha por origem. `leads.origin` confirmado real e obrigatório antes de
   * iniciar esta fase (`CreateLeadDto`, `LEAD_ORIGINS`) — nunca presumido.
   */
  async leadOriginPerformance(tenantContext: TenantContext, viewerEmail: string) {
    const [allLeads, allOpportunities] = await Promise.all([
      this.leads.list(tenantContext, viewerEmail),
      this.opportunities.list(tenantContext, viewerEmail),
    ]);
    const opportunityById = new Map(allOpportunities.map((o) => [o.id, o]));

    const buckets = new Map<
      string,
      {
        origin: string;
        leadsCount: number;
        convertedCount: number;
        wonCount: number;
        wonValue: number;
      }
    >();
    for (const lead of allLeads) {
      const origin = lead.origin.trim() || "Não informado";
      const bucket = buckets.get(origin) ?? {
        origin,
        leadsCount: 0,
        convertedCount: 0,
        wonCount: 0,
        wonValue: 0,
      };
      bucket.leadsCount += 1;
      if (lead.convertedOpportunityId) {
        bucket.convertedCount += 1;
        const opportunity = opportunityById.get(lead.convertedOpportunityId);
        if (opportunity?.stageType === "ganha") {
          bucket.wonCount += 1;
          bucket.wonValue += valorNaMoedaBase(opportunity);
        }
      }
      buckets.set(origin, bucket);
    }

    return [...buckets.values()]
      .map((bucket) => ({
        ...bucket,
        conversionRate: bucket.leadsCount > 0 ? bucket.convertedCount / bucket.leadsCount : 0,
      }))
      .sort((a, b) => b.leadsCount - a.leadsCount);
  }

  /**
   * Grupo 2 "Metas e forecast" (doc 12 §3 Fase 18), **generalizado na Fase 5 do doc 14**
   * (escopo 4, D22): apura QUALQUER métrica do catálogo, respeitando a direção, e monta a
   * cascata organização → equipe → vendedor.
   *
   * O nome do endpoint continua `/analytics/forecast` para não quebrar quem já consome, mas o
   * que ele devolve agora é o progresso de todas as metas — as monetárias continuam trazendo
   * `openPipelineValue`/`weightedForecastValue`/`wonValue` com o mesmo significado de antes.
   */
  async forecast(tenantContext: TenantContext, viewerEmail: string) {
    const [
      targets,
      allOpportunities,
      closedOpportunities,
      allUsers,
      allMeetings,
      allTasks,
      allCommunications,
      addendumDeltas,
    ] = await Promise.all([
      this.salesTargets.list(tenantContext, viewerEmail),
      this.opportunities.list(tenantContext, viewerEmail),
      this.opportunities.listClosed(tenantContext, viewerEmail),
      this.usersTeams.listUsers(tenantContext),
      this.meetings.list(tenantContext, viewerEmail, {}),
      this.tasks.list(tenantContext, viewerEmail, {}),
      this.communications.list(tenantContext, viewerEmail, {}),
      this.opportunities.listAddendumDeltas(tenantContext, viewerEmail),
    ]);

    if (targets.length === 0) return [];

    // Uma única consulta de tempo de resposta cobrindo o intervalo de TODAS as metas — medir
    // por meta faria N consultas com janelas sobrepostas.
    const fuso = await this.opportunities.fusoDaOrganizacao(tenantContext);
    const periodStarts = targets.map((t) =>
      inicioDoPeriodo(toDateOnly(t.periodStart), fuso).getTime(),
    );
    const periodEnds = targets.map((t) => fimDoPeriodo(toDateOnly(t.periodEnd), fuso).getTime());
    const responseHours = await this.communications.firstResponseHours(
      tenantContext,
      new Date(Math.min(...periodStarts)),
      new Date(Math.max(...periodEnds)),
    );

    const teamMembersByTeamId = new Map<string, string[]>();
    for (const u of allUsers) {
      if (!u.teamId) continue;
      const members = teamMembersByTeamId.get(u.teamId) ?? [];
      members.push(u.id);
      teamMembersByTeamId.set(u.teamId, members);
    }

    const data: MeasurementData = {
      addendumDeltas,
      closed: closedOpportunities.map((o) => ({
        ownerUserId: o.ownerUserId,
        stageType: o.stageType,
        value: o.value,
        currency: o.currency,
        closedAt: o.closedAt,
        createdAt: o.createdAt,
      })),
      open: allOpportunities.map((o) => ({
        ownerUserId: o.ownerUserId,
        value: o.value,
        currency: o.currency,
        probability: o.probability,
        nextAction: o.nextAction,
        createdAt: o.createdAt,
        status: o.status,
      })),
      meetings: allMeetings
        .filter((m) => m.situation !== "cancelada" && m.situation !== "nao_realizada")
        .map((m) => ({ userId: m.createdByUserId, at: m.scheduledAt })),
      tasksCompleted: allTasks
        .filter((t) => t.status === "concluida")
        .map((t) => ({ userId: t.assigneeUserId, at: t.completedAt })),
      communications: allCommunications.map((c) => ({ userId: c.assigneeUserId, at: c.createdAt })),
      responseHours,
    };

    const now = new Date();
    const childrenByParent = new Map<string, typeof targets>();
    for (const target of targets) {
      if (!target.parentTargetId) continue;
      const list = childrenByParent.get(target.parentTargetId) ?? [];
      list.push(target);
      childrenByParent.set(target.parentTargetId, list);
    }

    return targets.map((target) => {
      const ownerIds =
        target.userId !== null
          ? [target.userId]
          : target.teamId !== null
            ? (teamMembersByTeamId.get(target.teamId) ?? [])
            : null; // organização inteira
      const periodStart = inicioDoPeriodo(toDateOnly(target.periodStart), fuso);
      const periodEnd = fimDoPeriodo(toDateOnly(target.periodEnd), fuso);
      const measurementInput = { ownerIds, periodStart, periodEnd };

      const targetValue = Number(target.targetValue);
      let actual = measureMetric(target.metricKey, measurementInput, data);

      // Cobertura de pipeline é razão contra a meta de receita do MESMO escopo e período — é o
      // único ponto em que uma métrica depende de outra meta, e por isso é resolvido aqui e não
      // dentro da função pura de medição.
      if (target.metricKey === "cobertura_pipeline" && actual !== null) {
        const revenueTarget = targets.find(
          (t) =>
            t.metricKey === "receita_ganha" &&
            t.userId === target.userId &&
            t.teamId === target.teamId &&
            toDateOnly(t.periodStart) === toDateOnly(target.periodStart),
        );
        actual =
          revenueTarget && Number(revenueTarget.targetValue) > 0
            ? (actual / Number(revenueTarget.targetValue)) * 100
            : null;
      }

      const progress = evaluateTarget(
        target.metricKey,
        targetValue,
        actual,
        periodStart,
        periodEnd,
        now,
      );
      const metric = findMetric(target.metricKey);
      const children = childrenByParent.get(target.id) ?? [];
      const cascade = summarizeCascade(
        metric?.additive ?? false,
        targetValue,
        children.map((c) => Number(c.targetValue)),
      );

      // Campos monetários históricos preservados (a tela de Metas e forecast já os usava).
      const openInScope = data.open.filter(
        (o) =>
          o.status === "aberta" &&
          (ownerIds === null || (o.ownerUserId !== null && ownerIds.includes(o.ownerUserId))),
      );
      const openPipelineValue = somaNaMoedaBase(openInScope);
      const weightedForecastValue = openInScope.reduce(
        (sum, o) => sum + (valorNaMoedaBase(o) * (o.probability ?? 0)) / 100,
        0,
      );

      return {
        id: target.id,
        targetType:
          target.userId !== null
            ? ("vendedor" as const)
            : target.teamId !== null
              ? ("equipe" as const)
              : ("organizacao" as const),
        targetName: target.userName ?? target.teamName ?? "Organização",
        label: target.label,
        metricKey: target.metricKey,
        metricLabel: metric?.label ?? target.metricKey,
        metricGroup: metric?.group ?? null,
        unit: target.unit,
        direction: target.direction,
        source: target.source,
        /**
         * CRM-AUD2: dono da meta PESSOAL (só ele a remove — `requireWritable`). A tela esconde
         * "Remover" de quem não é o dono em vez de deixá-lo levar 403. Meta de liderança não
         * tem dono nesse sentido (quem gerencia é decidido por `sales_targets.write`): `null`.
         */
        ownerUserId: target.source === "pessoal" ? target.userId : null,
        parentTargetId: target.parentTargetId,
        periodStart: target.periodStart,
        periodEnd: target.periodEnd,
        targetValue,
        currency: target.currency,
        actualValue: progress.actual,
        attainmentRatio: progress.attainment,
        // Período que ainda não começou não está "no caminho" nem "em risco".
        status: periodStart.getTime() > Date.now() ? ("nao_iniciada" as const) : progress.status,
        isSnapshot: progress.snapshot,
        sourceNote: metric?.sourceNote ?? null,
        childrenCount: children.length,
        allocatedToChildren: cascade?.allocated ?? null,
        unallocated: cascade?.unallocated ?? null,
        overAllocated: cascade?.overAllocated ?? false,
        additive: metric?.additive ?? false,
        openPipelineValue,
        weightedForecastValue,
      };
    });
  }

  /** Catálogo de métricas disponíveis para cadastro de meta (doc 14 Fase 5 escopo 4). */
  metricCatalog() {
    return METRIC_CATALOG;
  }

  /**
   * `GET /analytics/pipeline-management` — a tela **Pipeline** (doc 14 §2 Fase 5 escopo 1, D18).
   *
   * Até aqui, "Pipeline" e "Oportunidades" eram o mesmo path (`nav.ts`): dois itens de menu,
   * uma tela. Esta é a visão gerencial que justifica a separação — previsão de fechamento,
   * conversão etapa a etapa, gargalo com tempo médio, e comparação entre pipelines e entre
   * vendedores. Sem arrastar card: quem move card é a tela de Oportunidades.
   *
   * Tudo aqui é **determinístico** (doc 14 §1.2 princípio 4). A IA entra por outro endpoint,
   * sobre estes mesmos números.
   */
  async pipelineManagement(
    tenantContext: TenantContext,
    viewerEmail: string,
    filters?: { pipelineId?: string; dealType?: string },
  ) {
    const [allOpportunities, transitions, allPipelines, allUsers] = await Promise.all([
      this.opportunities.list(tenantContext, viewerEmail),
      this.opportunities.listStageTransitions(tenantContext, viewerEmail),
      this.pipelines.list(tenantContext),
      this.usersTeams.listUsers(tenantContext),
    ]);
    const now = new Date();

    const scoped = allOpportunities.filter((o) => {
      if (filters?.pipelineId && o.pipelineId !== filters.pipelineId) return false;
      if (filters?.dealType && o.dealType !== filters.dealType) return false;
      return true;
    });
    const open = scoped.filter((o) => o.status === "aberta");
    // R4-3-010: funil das abertas de UM funil (o escolhido ou o padrão).
    const funnelPipeline = filters?.pipelineId
      ? allPipelines.find((p) => p.id === filters.pipelineId)
      : (allPipelines.find((p) => p.isDefault) ?? allPipelines[0]);
    const funnel = funnelPipeline
      ? buildPipelineFunnel(
          open,
          funnelPipeline.stages.filter((stage) => stage.type === "aberta"),
        )
      : [];

    const stageAnalytics = computeStageAnalytics(
      transitions as unknown as StageTransitionLike[],
      now,
      { pipelineId: filters?.pipelineId, dealType: filters?.dealType },
    );

    // --- previsão ---------------------------------------------------------------------------
    // Ponderada pela probabilidade da oportunidade; quando ela não tem probabilidade própria,
    // cai na `suggested_probability` da ETAPA (dado real do pipeline, migration 0005), e não em
    // um número inventado. Quem não tem nenhuma das duas entra com 0 e é contado à parte, para
    // a tela poder dizer quantos negócios estão fora da previsão em vez de escondê-los.
    const stageProbability = new Map<string, number | null>();
    for (const pipeline of allPipelines) {
      for (const stage of pipeline.stages) {
        stageProbability.set(stage.id, stage.suggestedProbability ?? null);
      }
    }
    let weighted = 0;
    let withoutProbability = 0;
    const byMonth = new Map<
      string,
      { month: string; value: number; weighted: number; count: number }
    >();
    for (const o of open) {
      const probability = o.probability ?? stageProbability.get(o.stageId) ?? null;
      if (probability === null) withoutProbability += 1;
      const weightedValue = (valorNaMoedaBase(o) * (probability ?? 0)) / 100;
      weighted += weightedValue;
      // `expected_close_date` é `date` e volta como `Date` — `String(date).slice(0, 7)` produzia
      // "Wed Sep" no eixo do gráfico (achado da crítica visual da Fase 5). Mesmo motivo de
      // `toDateOnly` existir.
      const month = o.expectedCloseDate ? toDateOnly(o.expectedCloseDate).slice(0, 7) : "sem-data";
      const bucket = byMonth.get(month) ?? { month, value: 0, weighted: 0, count: 0 };
      bucket.value += valorNaMoedaBase(o);
      bucket.weighted += weightedValue;
      bucket.count += 1;
      byMonth.set(month, bucket);
    }

    // --- comparação entre pipelines ----------------------------------------------------------
    const pipelineComparison = allPipelines.map((pipeline) => {
      const inPipeline = allOpportunities.filter((o) => o.pipelineId === pipeline.id);
      const openHere = inPipeline.filter((o) => o.status === "aberta");
      const wonHere = inPipeline.filter((o) => o.stageType === "ganha");
      const lostHere = inPipeline.filter((o) => o.stageType === "perdida");
      const closedCount = wonHere.length + lostHere.length;
      return {
        pipelineId: pipeline.id,
        pipelineName: pipeline.name,
        dealType: pipeline.dealType,
        isDefault: pipeline.isDefault,
        openCount: openHere.length,
        openValue: somaNaMoedaBase(openHere),
        openValueByCurrency: totaisPorMoeda(openHere),
        wonCount: wonHere.length,
        wonValue: somaNaMoedaBase(wonHere),
        wonValueByCurrency: totaisPorMoeda(wonHere),
        winRate: closedCount > 0 ? wonHere.length / closedCount : null,
      };
    });

    // --- comparação por vendedor -------------------------------------------------------------
    const nameById = new Map(allUsers.map((u) => [u.id, u.name]));
    const sellerBuckets = new Map<
      string,
      {
        sellerId: string;
        sellerName: string;
        openCount: number;
        openValue: number;
        openValueByCurrency: Record<string, number>;
        weighted: number;
        stalled: number;
        wonCount: number;
      }
    >();
    const lastTransitionByOpportunity = new Map<string, Date>();
    for (const t of transitions) {
      lastTransitionByOpportunity.set(t.opportunityId, new Date(t.changedAt));
    }
    for (const o of scoped) {
      const key = o.ownerUserId ?? "__sem_responsavel__";
      const bucket = sellerBuckets.get(key) ?? {
        sellerId: key,
        sellerName: o.ownerUserId ? (nameById.get(o.ownerUserId) ?? "—") : "Sem responsável",
        openCount: 0,
        openValue: 0,
        openValueByCurrency: {} as Record<string, number>,
        weighted: 0,
        stalled: 0,
        wonCount: 0,
      };
      if (o.status === "aberta") {
        bucket.openCount += 1;
        bucket.openValue += valorNaMoedaBase(o);
        bucket.openValueByCurrency[moedaDe(o)] =
          (bucket.openValueByCurrency[moedaDe(o)] ?? 0) + Number(o.value);
        const probability = o.probability ?? stageProbability.get(o.stageId) ?? 0;
        bucket.weighted += (valorNaMoedaBase(o) * probability) / 100;
        const lastMove = lastTransitionByOpportunity.get(o.id);
        if (lastMove && (now.getTime() - lastMove.getTime()) / 86_400_000 >= 21)
          bucket.stalled += 1;
      }
      if (o.stageType === "ganha") bucket.wonCount += 1;
      sellerBuckets.set(key, bucket);
    }

    // --- negócios parados ---------------------------------------------------------------------
    const stalled = open
      .map((o) => {
        const lastMove = lastTransitionByOpportunity.get(o.id) ?? null;
        const daysInStage = lastMove ? (now.getTime() - lastMove.getTime()) / 86_400_000 : null;
        return {
          id: o.id,
          name: o.name,
          companyName: o.companyName,
          stageName: o.stageName,
          ownerName: o.ownerName,
          value: Number(o.value),
          currency: moedaDe(o),
          daysInStage: daysInStage === null ? null : Math.floor(daysInStage),
        };
      })
      // doc 21 Fase 3: era `21` escrito à mão aqui e de novo em `risk-assessment.ts`.
      .filter((o) => o.daysInStage !== null && o.daysInStage >= STALE_STAGE_DAYS)
      .sort((a, b) => (b.daysInStage ?? 0) - (a.daysInStage ?? 0))
      .slice(0, 20);

    /**
     * Baixo B6 da revisão de segurança da Fase 5 (integridade de relatório, não
     * confidencialidade): `opportunities.list()` corta em 500 linhas. Acima disso, previsão,
     * comparação e negócios parados ficariam **silenciosamente** truncados — exatamente o tipo
     * de número que esta fase existiu para tornar honesto. A tela precisa poder dizer isso.
     */
    const truncated = allOpportunities.length >= OPPORTUNITY_LIST_LIMIT;

    /**
     * **Comparativo dos quatro indicadores da faixa** (doc 21 Fase 2).
     *
     * ⚠ Suprimido quando há filtro de pipeline ou de tipo de negócio, e a razão não é
     * conservadorismo: o snapshot diário é da ORGANIZAÇÃO inteira e sem recorte nenhum, então
     * comparar "a previsão do pipeline Enterprise hoje" com "a previsão de toda a organização
     * há sete dias" produziria uma variação enorme que não mede nada. Um número comparável ao
     * lado de um cartão filtrado é pior que nenhum — o leitor não tem como saber que a base
     * mudou debaixo dele.
     *
     * Pelo mesmo motivo, `HealthSeriesService` já devolve `restricted` para quem tem recorte de
     * perfil: os números da tela são do escopo do viewer, os do snapshot são da organização.
     *
     * "Sem probabilidade" é o indicador em que MENOR é melhor — cair significa que menos
     * negócios estão entrando na previsão com peso zero. Derivar a direção do sinal do número
     * pintaria essa queda de vermelho.
     */
    const temFiltro = Boolean(filters?.pipelineId || filters?.dealType);
    const serie = temFiltro
      ? { restricted: false, points: [] }
      : await this.healthSeries.read(tenantContext, viewerEmail, TREND_WINDOW_DAYS, {
          somenteAteOntem: true,
        });
    const pts = serie.points;
    const openValue = somaNaMoedaBase(open);
    const trends = {
      openCount: countTrend(open.length, pts, (m) => m.opportunitiesOpen, "maior-e-melhor"),
      openValue: countTrend(openValue, pts, (m) => m.opportunitiesOpenValue, "maior-e-melhor"),
      weightedForecastValue: countTrend(
        weighted,
        pts,
        (m) => m.weightedForecastValue,
        "maior-e-melhor",
      ),
      opportunitiesWithoutProbability: countTrend(
        withoutProbability,
        pts,
        (m) => m.opportunitiesWithoutProbability,
        "menor-e-melhor",
      ),
      available: !temFiltro && !serie.restricted && pts.length > 0,
      note: temFiltro
        ? "A comparação com o período anterior fica de fora enquanto houver filtro de pipeline ou tipo de negócio: a série diária é da organização inteira, sem recorte."
        : notaDaSerie(pts.length, TREND_WINDOW_DAYS, serie.restricted),
    };

    return {
      funnel,
      funnelPipelineName: funnelPipeline?.name ?? null,
      truncated,
      truncationNote: truncated
        ? `A visão considera as ${OPPORTUNITY_LIST_LIMIT} oportunidades mais recentes do seu escopo. Com mais que isso, use os filtros de pipeline e tipo de negócio para reduzir o recorte.`
        : null,
      pipelines: allPipelines.map((p) => ({
        id: p.id,
        name: p.name,
        dealType: p.dealType,
        isDefault: p.isDefault,
      })),
      appliedFilters: {
        pipelineId: filters?.pipelineId ?? null,
        dealType: filters?.dealType ?? null,
      },
      openCount: open.length,
      openValue,
      openValueByCurrency: totaisPorMoeda(open),
      weightedForecastValue: weighted,
      weightedForecastValueByCurrency: totaisPorMoeda(open, (o) => {
        const p = o.probability ?? stageProbability.get(o.stageId) ?? 0;
        return p / 100;
      }),
      opportunitiesWithoutProbability: withoutProbability,
      trends,
      forecastByMonth: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month)),
      stageAnalytics,
      pipelineComparison,
      sellerComparison: [...sellerBuckets.values()].sort((a, b) => b.openValue - a.openValue),
      stalledOpportunities: stalled,
    };
  }

  /**
   * Evolução no tempo de risco e qualidade (doc 14 §2 Fase 5 escopo 5).
   *
   * Lê `pipeline_health_snapshots`, gravado uma vez por dia pela varredura do Temporal. **Não
   * calcula nada retroativo**: antes da primeira varredura a série é vazia, e a resposta diz
   * isso (`available: false`) em vez de desenhar uma linha reta a partir do valor de hoje —
   * que é o que uma tela honesta deve fazer com uma métrica que ainda não tem passado.
   */
  async healthTrend(tenantContext: TenantContext, viewerEmail: string, days = 30) {
    const limit = Math.min(Math.max(Number.isFinite(days) ? days : 30, 1), 365);

    /**
     * ⚠ Achado M1 da revisão de segurança da Fase 5. Este endpoint é o único da tela cujo dado
     * é **agregado da organização inteira** (o snapshot é organizacional por desenho — é o que
     * faz sentido comparar entre dias). Todos os irmãos passam por
     * `opportunities.list(tenantContext, viewerEmail)` e herdam `resolveScopeCondition`; este
     * não herdava nada, e o revisor mediu um `pre-vendas` que enxerga 0 oportunidades lendo o
     * valor total do pipeline aberto da organização.
     *
     * A correção **não** é escopar o snapshot (isso destruiria a série): é não servi-lo a quem
     * tem recorte. Quem vê todas as oportunidades — `org_admin` e perfis `legacy` — continua vendo
     * (CRM-B: `executivo-comercial` e `visualizador` agora só a própria carteira, sem a série); para os demais a resposta diz que a série não está
     * disponível para o perfil, em vez de devolver número que eles não deveriam somar.
     */
    // doc 21 Fase 2: a checagem de recorte e a leitura dos snapshots passaram a viver em
    // `HealthSeriesService`, para nenhuma rota nova poder esquecer de repetir a primeira.
    const { restricted, points } = await this.healthSeries.read(tenantContext, viewerEmail, limit);
    return {
      available: !restricted && points.length > 0,
      points,
      note:
        restricted || points.length === 0 || points.length < 7
          ? notaDaSerie(points.length, 7, restricted)
          : null,
    };
  }

  /**
   * Ação em lote sobre itens de qualidade/risco (doc 14 §2 Fase 5 escopo 5).
   *
   * Duas ações, ambas passando pelos serviços donos (`TasksService`/`OpportunitiesService`) e
   * não por SQL direto: é o que garante que a permissão, o escopo de visibilidade e o
   * `audit_log` de cada entidade continuem valendo — uma ação em lote que escrevesse direto na
   * tabela seria uma porta lateral em volta de todos os guards.
   *
   * O resultado é **por item**: um lote de 50 em que 3 falham reporta os 3, com o motivo. Falha
   * silenciosa em lote é como o usuário perde a confiança na tela inteira.
   */
  async bulkAction(
    tenantContext: TenantContext,
    viewerEmail: string,
    input: {
      action: "criar_tarefa" | "atribuir_responsavel";
      entity: "opportunity" | "company";
      entityIds: string[];
      assigneeUserId?: string;
      taskTitle?: string;
      dueAt?: string;
    },
  ) {
    if (input.entityIds.length === 0) throw new BadRequestException("nenhum item selecionado");
    if (input.entityIds.length > 100) throw new BadRequestException("no máximo 100 itens por lote");
    if (input.action === "atribuir_responsavel") {
      if (!input.assigneeUserId) throw new BadRequestException("informe o responsável a atribuir");
      if (input.entity !== "opportunity")
        throw new BadRequestException("atribuir responsável em lote só vale para oportunidades");
      // CMCRM-Q3: mesmo perfil da fila de atribuição; recusa o lote inteiro (403) antes de tocar item.
      await this.opportunities.assertViewerPodeAtribuir(tenantContext, viewerEmail);
    }
    if (input.action === "criar_tarefa" && !input.taskTitle)
      throw new BadRequestException("informe o título da tarefa");

    const results: Array<{ entityId: string; ok: boolean; error?: string }> = [];
    for (const entityId of input.entityIds) {
      try {
        if (input.action === "atribuir_responsavel") {
          // CRM-L13: o mesmo caminho da fila (dono nulo, inativo ou troca pela gestão), não `update()`.
          await this.opportunities.assignOwner(
            tenantContext,
            viewerEmail,
            entityId,
            input.assigneeUserId!,
          );
        } else {
          await this.tasks.create(tenantContext, viewerEmail, {
            title: input.taskTitle!,
            assigneeUserId: input.assigneeUserId,
            dueAt: input.dueAt,
            priority: "media",
            origin: "manual",
            ...(input.entity === "opportunity"
              ? { opportunityId: entityId }
              : { companyId: entityId }),
          } as never);
        }
        results.push({ entityId, ok: true });
      } catch (error) {
        results.push({
          entityId,
          ok: false,
          error: error instanceof Error ? error.message : "falha desconhecida",
        });
      }
    }
    return {
      requested: input.entityIds.length,
      succeeded: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }
}
