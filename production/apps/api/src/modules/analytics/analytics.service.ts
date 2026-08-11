import { Inject, Injectable } from "@nestjs/common";
import type { TenantContext } from "db";
import { CommunicationsService } from "../communications/communications.service.js";
import { CompaniesService } from "../companies/companies.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { MeetingsService } from "../meetings/meetings.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import {
  buildPipelineFunnel,
  type PipelineFunnelStageDto,
} from "../pipelines/pipeline-funnel.util.js";
import { PipelinesService } from "../pipelines/pipelines.service.js";
import { SalesTargetsService } from "../sales-targets/sales-targets.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { UsersTeamsService } from "../users-teams/users-teams.service.js";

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
 * Mesma heurística de `prototype/apps/web/src/pages/reports/ReportsPage.tsx`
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

export function opportunityRiskReasons(opportunity: OpportunityLike): string[] {
  const reasons = [...(opportunity.risks ?? [])];
  if (!opportunity.nextAction) reasons.push("Sem próxima ação definida");
  return reasons;
}

/**
 * Agrega valor (soma de `value`) de oportunidades abertas por uma dimensão qualquer
 * (estágio/origem/equipe/vendedor, Fase 10 doc 12 §3) — usado por `pipelineOverview()` para
 * alimentar `DistributionPieChart` (design-system) em várias telas sem endpoint novo por
 * dimensão. `keyOf`/`labelOf` recebem a MESMA oportunidade; quando `keyOf` retorna `null`
 * (dado real ausente, ex. `origin` nunca preenchido), tudo cai no bucket `fallbackLabel`
 * (chave fixa `"__sem_dado__"`) em vez de virar uma fatia "null" sem rótulo.
 */
function groupOpenValueBy<T extends { value: number | string }>(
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
    const value = Number(opportunity.value);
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
  ) {}

  async pipelineOverview(tenantContext: TenantContext, viewerEmail: string) {
    const [allOpportunities, allTasks, allCompanies, allPipelines, allUsers] = await Promise.all([
      this.opportunities.list(tenantContext, viewerEmail),
      this.tasks.list(tenantContext, viewerEmail, {}),
      this.companies.list(tenantContext),
      this.pipelines.list(tenantContext),
      this.usersTeams.listUsers(tenantContext),
    ]);
    const defaultPipeline = allPipelines.find((p) => p.isDefault) ?? allPipelines[0];
    const funnel: PipelineFunnelStageDto[] = defaultPipeline
      ? buildPipelineFunnel(allOpportunities, defaultPipeline.stages)
      : [];

    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");
    const openPipelineValue = openOpportunities.reduce((total, o) => total + Number(o.value), 0);
    const wonValue = allOpportunities
      .filter((o) => o.stageType === "ganha")
      .reduce((total, o) => total + Number(o.value), 0);
    const riskyOpportunitiesCount = openOpportunities.filter(
      (o) => opportunityRiskLevel({ risks: o.risks, nextAction: o.nextAction }) !== "baixo",
    ).length;

    // Comparado com `new Date()` real no momento da chamada (nunca uma data fixa de fixture —
    // achado de placeholder do protótipo, não repetido em produção, doc 10 §3 desta fase).
    const now = new Date();
    const overdueTasksCount = allTasks.filter(
      (t) =>
        t.status !== "concluida" &&
        t.status !== "cancelada" &&
        t.dueAt !== null &&
        new Date(t.dueAt) < now,
    ).length;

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
      (o) => o.origin!.trim(),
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

    return {
      openPipelineValue,
      wonValue,
      riskyOpportunitiesCount,
      overdueTasksCount,
      companiesCount: allCompanies.length,
      openOpportunitiesCount: openOpportunities.length,
      funnel,
      distributionByStage,
      distributionByOrigin,
      distributionBySeller,
      distributionByTeam,
    };
  }

  async pipelineRisk(tenantContext: TenantContext, viewerEmail: string, teamId?: string) {
    const allOpportunities = await this.opportunities.list(tenantContext, viewerEmail);
    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");

    let ownerTeamById: Map<string, string | null> | undefined;
    if (teamId) {
      const users = await this.usersTeams.listUsers(tenantContext);
      ownerTeamById = new Map(users.map((u) => [u.id, u.teamId]));
    }

    return openOpportunities
      .filter(
        (o) => !teamId || (o.ownerUserId ? ownerTeamById?.get(o.ownerUserId) === teamId : false),
      )
      .map((o) => {
        const riskLevel = opportunityRiskLevel({ risks: o.risks, nextAction: o.nextAction });
        return {
          id: o.id,
          name: o.name,
          value: o.value,
          companyId: o.companyId,
          companyName: o.companyName,
          ownerUserId: o.ownerUserId,
          ownerName: o.ownerName,
          riskLevel,
          reasons: opportunityRiskReasons({ risks: o.risks, nextAction: o.nextAction }),
        };
      })
      .filter((o) => o.riskLevel !== "baixo");
  }

  /**
   * 4 dos 5 grupos do protótipo (doc 10 §3 Fase 11 + doc 12 Fase 6): "oportunidades sem
   * stakeholder mapeado" continua fora — `opportunities.stakeholders` nunca existiu no schema
   * real (nem a aba Stakeholders da Oportunidade 360 foi modelada, confirmado na doc 12 Fase
   * 4/5), inventar coluna nova só para replicar essa 1 métrica violaria a instrução desta
   * fase. "Empresas sem grupo econômico" ENTROU (achado real doc 12 Fase 6): o comentário
   * original desta função dizia que `companies.economic_group_id` "nunca existiu no schema
   * real de produção" — isso ficou desatualizado a partir da doc 12 Fase 1 (mesmo plano),
   * que criou o módulo `economic-groups` de verdade; a métrica só nunca foi religada aqui.
   */
  async dataQuality(tenantContext: TenantContext, viewerEmail: string) {
    const [allOpportunities, allPeople, allLeads, allCompanies] = await Promise.all([
      this.opportunities.list(tenantContext, viewerEmail),
      this.people.list(tenantContext),
      this.leads.list(tenantContext, viewerEmail),
      this.companies.list(tenantContext),
    ]);

    const opportunitiesWithoutNextAction = allOpportunities
      .filter((o) => o.status === "aberta" && !o.nextAction)
      .map((o) => ({ id: o.id, name: o.name, companyName: o.companyName }));

    const peopleWithoutPhone = allPeople
      .filter((p) => !p.phones || p.phones.length === 0)
      .map((p) => ({ id: p.id, name: p.name }));

    const ambiguousLeads = allLeads
      .filter(
        (l) => Array.isArray(l.ambiguousMatches) && (l.ambiguousMatches as unknown[]).length > 0,
      )
      .map((l) => ({ id: l.id, contactName: l.contactName, channelHandle: l.channelHandle }));

    const companiesWithoutGroup = allCompanies
      .filter((c) => !c.economicGroupId)
      .map((c) => ({ id: c.id, name: c.name }));

    return {
      opportunitiesWithoutNextAction,
      peopleWithoutPhone,
      ambiguousLeads,
      companiesWithoutGroup,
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

    const start = periodStart ? new Date(periodStart) : null;
    const end = periodEnd ? new Date(`${periodEnd}T23:59:59.999Z`) : null;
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
      (new Date(o.closedAt).getTime() - new Date(o.createdAt).getTime()) / 86_400_000;
    const avgCycleDays = (list: typeof closed) =>
      list.length > 0 ? list.reduce((sum, o) => sum + cycleDaysOf(o), 0) / list.length : null;

    const lossReasons = new Map<string, number>();
    for (const o of lost) {
      const reason = o.outcomeReason?.trim() || "Não informado";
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
        (o) => o.origin!.trim(),
        "Não informado",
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
    const now = new Date();
    const defaultStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10);
    const defaultEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
      .toISOString()
      .slice(0, 10);
    const start = new Date(periodStart ?? defaultStart);
    const end = new Date(`${periodEnd ?? defaultEnd}T23:59:59.999Z`);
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
          bucket.wonValue += Number(opportunity.value);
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
   * Grupo 2 "Metas e forecast" (doc 12 §3 Fase 18): para cada meta real cadastrada
   * (`SalesTargetsService`), cobertura de pipeline (aberto / meta), forecast ponderado
   * (soma de `valor * probabilidade` das oportunidades abertas do escopo) e atingimento
   * real (ganho no período da meta / meta) — período do relatório é o período DA META
   * (definido livremente por quem cadastrou), não um filtro global desta tela.
   */
  async forecast(tenantContext: TenantContext, viewerEmail: string) {
    const [targets, allOpportunities, closedOpportunities, allUsers] = await Promise.all([
      this.salesTargets.list(tenantContext, viewerEmail),
      this.opportunities.list(tenantContext, viewerEmail),
      this.opportunities.listClosed(tenantContext, viewerEmail),
      this.usersTeams.listUsers(tenantContext),
    ]);

    const teamMembersByTeamId = new Map<string, string[]>();
    for (const u of allUsers) {
      if (!u.teamId) continue;
      const members = teamMembersByTeamId.get(u.teamId) ?? [];
      members.push(u.id);
      teamMembersByTeamId.set(u.teamId, members);
    }

    return targets.map((target) => {
      const ownerIds = target.userId
        ? [target.userId]
        : (teamMembersByTeamId.get(target.teamId ?? "") ?? []);
      const periodStart = new Date(target.periodStart);
      const periodEnd = new Date(`${target.periodEnd}T23:59:59.999Z`);

      const openInScope = allOpportunities.filter(
        (o) => o.status === "aberta" && o.ownerUserId && ownerIds.includes(o.ownerUserId),
      );
      const openPipelineValue = openInScope.reduce((sum, o) => sum + Number(o.value), 0);
      const weightedForecastValue = openInScope.reduce(
        (sum, o) => sum + (Number(o.value) * (o.probability ?? 0)) / 100,
        0,
      );

      const wonInPeriod = closedOpportunities.filter((o) => {
        if (o.stageType !== "ganha" || !o.ownerUserId || !ownerIds.includes(o.ownerUserId))
          return false;
        const closedAt = new Date(o.closedAt);
        return closedAt >= periodStart && closedAt <= periodEnd;
      });
      const wonValue = wonInPeriod.reduce((sum, o) => sum + Number(o.value), 0);

      const amount = Number(target.amount);
      return {
        id: target.id,
        targetType: target.userId ? ("vendedor" as const) : ("equipe" as const),
        targetName: target.userName ?? target.teamName ?? "—",
        periodStart: target.periodStart,
        periodEnd: target.periodEnd,
        amount,
        currency: target.currency,
        openPipelineValue,
        weightedForecastValue,
        wonValue,
        coverageRatio: amount > 0 ? openPipelineValue / amount : null,
        achievementRatio: amount > 0 ? wonValue / amount : null,
      };
    });
  }
}
