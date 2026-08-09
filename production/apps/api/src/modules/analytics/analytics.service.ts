import { Inject, Injectable } from "@nestjs/common";
import type { TenantContext } from "db";
import { CompaniesService } from "../companies/companies.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import { buildPipelineFunnel, type PipelineFunnelStageDto } from "../pipelines/pipeline-funnel.util.js";
import { PipelinesService } from "../pipelines/pipelines.service.js";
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
    const funnel: PipelineFunnelStageDto[] = defaultPipeline ? buildPipelineFunnel(allOpportunities, defaultPipeline.stages) : [];

    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");
    const openPipelineValue = openOpportunities.reduce((total, o) => total + Number(o.value), 0);
    const wonValue = allOpportunities.filter((o) => o.stageType === "ganha").reduce((total, o) => total + Number(o.value), 0);
    const riskyOpportunitiesCount = openOpportunities.filter(
      (o) => opportunityRiskLevel({ risks: o.risks, nextAction: o.nextAction }) !== "baixo",
    ).length;

    // Comparado com `new Date()` real no momento da chamada (nunca uma data fixa de fixture —
    // achado de placeholder do protótipo, não repetido em produção, doc 10 §3 desta fase).
    const now = new Date();
    const overdueTasksCount = allTasks.filter(
      (t) => t.status !== "concluida" && t.status !== "cancelada" && t.dueAt !== null && new Date(t.dueAt) < now,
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
      .filter((o) => !teamId || (o.ownerUserId ? ownerTeamById?.get(o.ownerUserId) === teamId : false))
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
      .filter((l) => Array.isArray(l.ambiguousMatches) && (l.ambiguousMatches as unknown[]).length > 0)
      .map((l) => ({ id: l.id, contactName: l.contactName, channelHandle: l.channelHandle }));

    const companiesWithoutGroup = allCompanies
      .filter((c) => !c.economicGroupId)
      .map((c) => ({ id: c.id, name: c.name }));

    return { opportunitiesWithoutNextAction, peopleWithoutPhone, ambiguousLeads, companiesWithoutGroup };
  }
}
