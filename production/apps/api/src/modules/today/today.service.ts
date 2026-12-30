import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import {
  diaDaOrganizacao,
  diasDeAtrasoDoFechamento,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import {
  buildTrendWindow,
  dayKey,
  pointsDelta,
  relativeDeltaPct,
  trendOf,
  type TrendMetric,
} from "../../common/trend-window.js";
import { KYSELY_DB } from "../../db/db.module.js";
import { AiRunsService } from "../ai-runs/ai-runs.service.js";
import { ApprovalsService } from "../approvals/approvals.service.js";
import { CommunicationsService } from "../communications/communications.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { PeopleService } from "../people/people.service.js";
import {
  buildPipelineFunnel,
  type PipelineFunnelStageDto,
} from "../pipelines/pipeline-funnel.util.js";
import { PipelinesService } from "../pipelines/pipelines.service.js";
import { StakeholdersService } from "../stakeholders/stakeholders.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import type { TodayAgendaItemDto } from "./dto/agenda.dto.js";
import { somaNaMoedaBase, totaisPorMoeda, valorNaMoedaBase } from "../shared/moeda.js";

/** Fase 4 do doc 20 — data como o banco a devolve: `Date` do driver, string do JSON, ou nada. */
type DataDoBanco = string | Date | null;

/** Fase 4 do doc 20 — as três formas que alimentam a pauta, cada uma do seu serviço dono. */
interface AgendaRecomendacao {
  title?: string;
  approvalId?: string;
}
interface AgendaTarefa {
  id: string;
  title: string;
  dueAt?: DataDoBanco;
  status?: string;
}
interface AgendaOportunidade {
  id: string;
  name: string;
  status?: string;
  lastContactAt?: DataDoBanco;
  nextAction?: string | null;
  expectedCloseDate?: DataDoBanco;
}

/**
 * A forma de indicador com variação do Meu Dia. Desde o doc 21 Fase 2 é o tipo compartilhado
 * `TrendMetric` (`common/trend-window.ts`) — Empresas, Contatos e Pipeline passam a usar o
 * mesmo. O alias continua porque `TodayMetricsDto` e os testes o nomeiam.
 */
export type TodayTrendMetric = TrendMetric;

export interface TodayMetricsDto {
  pipelineOwned: TodayTrendMetric & {
    currency: "BRL";
    valueByCurrency: Record<string, number>;
    funnel: PipelineFunnelStageDto[];
  };
  avgResponseTimeHours: TodayTrendMetric;
  aiRecommendationApprovalRate: TodayTrendMetric;
  stakeholderCoverage: { coveredCount: number; totalCount: number };
  generatedAt: string;
}

export interface TodayRecommendationDto {
  approvalId: string;
  itemId: string;
  title: string;
  reason: string | null;
  agentKey: string | null;
  confidence: number | null;
  actionLabel: string;
  relatedOpportunityId: string | null;
  relatedOpportunityName: string | null;
  relatedLeadId: string | null;
  relatedLeadName: string | null;
  createdAt: string;
}

/**
 * Dona de `GET /today/*` (doc 12 §3 Fase 2, "Meu Dia") — nenhuma tabela própria, só leitura
 * agregada em cima do `list()`/método público de cada módulo dono, mesmo padrão já usado por
 * `AnalyticsService` (Fase 11 do Gate F, doc 10 §3): `pipelineOwned`/`stakeholderCoverage`
 * reaproveitam `OpportunitiesService`/`PeopleService`; `avgResponseTimeHours` reaproveita uma
 * agregação nova exposta por `CommunicationsService` (dona de `communication_messages`);
 * `aiRecommendationApprovalRate` e a fila de recomendações reaproveitam `ApprovalsService`
 * (categoria 'ia', já provada real na Fase 10 do Gate F) + `AiRunsService` (confiança do run
 * original) — nenhum agente novo criado aqui, só religação de UI a dado real.
 *
 * Sem tabela de snapshot diário: os sparklines dos últimos 7 dias são recomputados a partir
 * de timestamps reais já existentes (`opportunities.created_at`, `communication_messages.
 * sent_at`, `approval_items.decided_at`) a cada chamada — decisão registrada (doc 12 §6):
 * volume real de dado de teste é baixo, mesma disciplina "3 linhas simples > abstração
 * prematura" já usada no resto do backend. `pipelineOwned.sparkline` é uma visão cumulativa
 * por data de criação (não um snapshot histórico real de valor por dia, que exigiria uma
 * tabela nova) — simplificação honesta, não fabricação: some/caem oportunidades reais, só
 * não reflete mudança de valor/estágio ao longo do tempo.
 */
@Injectable()
export class TodayService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
    @Inject(CommunicationsService) private readonly communications: CommunicationsService,
    @Inject(ApprovalsService) private readonly approvals: ApprovalsService,
    @Inject(AiRunsService) private readonly aiRuns: AiRunsService,
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(PipelinesService) private readonly pipelines: PipelinesService,
    // Fase 4 do doc 20 — a pauta precisa das tarefas do dia, com o recorte de perfil que
    // `TasksService.listMyDay` já aplica.
    @Inject(TasksService) private readonly tasks: TasksService,
    // CMCRM-046: decisor confirmado NA OPORTUNIDADE (não só por empresa) — ver o comentário
    // de `listOpportunityIdsWithConfirmedDecisionMaker`.
    @Inject(StakeholdersService) private readonly stakeholders: StakeholdersService,
  ) {}

  /** Mesmo padrão de `resolveViewer`/`resolveActor` já duplicado em todo módulo do sistema (resolve o `users.id` pelo e-mail da sessão, herança de quando o `sub` não era o `users.id`). */
  private async resolveViewerId(
    tenantContext: TenantContext,
    email: string,
  ): Promise<string | null> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const user = await trx
        .selectFrom("users")
        .select("id")
        .where("email", "=", email)
        .executeTakeFirst();
      return user?.id ?? null;
    });
  }

  /**
   * `approvalsList`: a fila já pedida pelo agregador, para a mesma requisição não a montar de
   * novo. Ausente = busca aqui.
   */
  async getMetrics(
    tenantContext: TenantContext,
    viewerEmail: string,
    approvalsList?: ReturnType<ApprovalsService["list"]>,
  ): Promise<TodayMetricsDto> {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    const { dayKeys, cutoffStart, previousWindowStart } = buildTrendWindow();

    const [
      allOpportunities,
      responseSamples,
      allApprovals,
      decisionMakerCompanyIds,
      allPipelines,
      decisionMakerOpportunityIds,
    ] = await Promise.all([
      this.opportunities.list(tenantContext, viewerEmail),
      this.communications.getResponseTimeSamples(tenantContext, viewerEmail),
      approvalsList ?? this.approvals.list(tenantContext, viewerEmail),
      this.people.listCompanyIdsWithDecisionMaker(tenantContext),
      this.pipelines.list(tenantContext),
      this.stakeholders.listOpportunityIdsWithConfirmedDecisionMaker(tenantContext),
    ]);

    // --- Pipeline sob sua responsabilidade ---
    const ownedOpen = allOpportunities.filter(
      (o) => o.status === "aberta" && o.ownerUserId === userId,
    );
    const pipelineValue = somaNaMoedaBase(ownedOpen);
    // Funil de conversão (doc 12 §3 Fase 9) — mesmo escopo "dono" de `ownedOpen`, mas inclui
    // `ganha` também (não só `aberta`) para que o estágio final do funil reflita fechamento
    // real, mesma decisão já tomada em `buildPipelineFunnel` para o funil de organização
    // inteira do `AnalyticsService`.
    const ownedAll = allOpportunities.filter((o) => o.ownerUserId === userId);
    const defaultPipeline = allPipelines.find((p) => p.isDefault) ?? allPipelines[0];
    const pipelineFunnel: PipelineFunnelStageDto[] = defaultPipeline
      ? buildPipelineFunnel(ownedAll, defaultPipeline.stages)
      : [];
    const pipelineSparkline = dayKeys.map((key) => {
      const cutoff = new Date(`${key}T23:59:59.999Z`);
      return ownedOpen
        .filter((o) => new Date(o.createdAt) <= cutoff)
        .reduce((sum, o) => sum + valorNaMoedaBase(o), 0);
    });
    // A base aqui é o PRIMEIRO PONTO da própria série (a carteira como estava há 7 dias), e
    // não a janela anterior: `pipelineSparkline` é cumulativa por data de criação, então o
    // ponto zero já É o valor de então.
    const pipelineDeltaPct = relativeDeltaPct(pipelineValue, pipelineSparkline[0]);

    // --- Tempo médio de resposta ---
    const recentSamples = responseSamples.filter((s) => s.respondedAt >= cutoffStart);
    const avgResponseHours =
      recentSamples.length > 0
        ? recentSamples.reduce((sum, s) => sum + s.hours, 0) / recentSamples.length
        : 0;
    const responseSparkline = dayKeys.map((key) => {
      const daySamples = recentSamples.filter((s) => dayKey(s.respondedAt) === key);
      if (daySamples.length === 0) return avgResponseHours;
      return daySamples.reduce((sum, s) => sum + s.hours, 0) / daySamples.length;
    });
    const previousResponseSamples = responseSamples.filter(
      (s) => s.respondedAt < cutoffStart && s.respondedAt >= previousWindowStart,
    );
    const previousAvgResponseHours =
      previousResponseSamples.length > 0
        ? previousResponseSamples.reduce((sum, s) => sum + s.hours, 0) /
          previousResponseSamples.length
        : undefined;
    const responseDeltaPct = relativeDeltaPct(avgResponseHours, previousAvgResponseHours);

    // --- Aprovação das recomendações de IA ---
    const iaItems = allApprovals.filter((a) => a.category === "ia").flatMap((a) => a.items);
    const decidedItems = iaItems.filter(
      (item) => item.status === "aprovado" || item.status === "rejeitado",
    );
    const approvalRateOf = (items: typeof decidedItems) =>
      items.length > 0
        ? Math.round((items.filter((i) => i.status === "aprovado").length / items.length) * 100)
        : 0;
    const recentDecided = decidedItems.filter(
      (item) => item.decidedAt && new Date(item.decidedAt) >= cutoffStart,
    );
    const currentApprovalRate = approvalRateOf(
      recentDecided.length > 0 ? recentDecided : decidedItems,
    );
    const approvalSparkline = dayKeys.map((key) => {
      const dayItems = decidedItems.filter(
        (item) => item.decidedAt && dayKey(new Date(item.decidedAt)) === key,
      );
      return dayItems.length > 0 ? approvalRateOf(dayItems) : currentApprovalRate;
    });
    const previousDecided = decidedItems.filter(
      (item) =>
        item.decidedAt &&
        new Date(item.decidedAt) < cutoffStart &&
        new Date(item.decidedAt) >= previousWindowStart,
    );
    const previousApprovalRate =
      previousDecided.length > 0 ? approvalRateOf(previousDecided) : undefined;
    const approvalDeltaPts = pointsDelta(currentApprovalRate, previousApprovalRate);

    // --- Cobertura de stakeholders ---
    // CMCRM-046: sinal principal é o decisor confirmado NA PRÓPRIA oportunidade
    // (`opportunity_stakeholders`, aba Stakeholders) — `decisionMakerCompanyIds`
    // (`people.decision_role` por EMPRESA) continua de fallback para quem nunca abriu a aba
    // Stakeholders mas já tinha um decisor cadastrado na empresa.
    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");
    const coveredCount = openOpportunities.filter(
      (o) => decisionMakerOpportunityIds.has(o.id) || decisionMakerCompanyIds.has(o.companyId),
    ).length;

    return {
      pipelineOwned: {
        value: pipelineValue,
        currency: "BRL",
        valueByCurrency: totaisPorMoeda(ownedOpen),
        deltaPct: pipelineDeltaPct,
        trend: trendOf(pipelineDeltaPct, "maior-e-melhor"),
        sparkline: pipelineSparkline,
        funnel: pipelineFunnel,
      },
      avgResponseTimeHours: {
        value: Math.round(avgResponseHours * 10) / 10,
        deltaPct: responseDeltaPct,
        // menor tempo de resposta é melhor — delta negativo (caiu) sai verde.
        trend: trendOf(responseDeltaPct, "menor-e-melhor"),
        sparkline: responseSparkline.map((v) => Math.round(v * 10) / 10),
      },
      aiRecommendationApprovalRate: {
        value: currentApprovalRate,
        deltaPts: approvalDeltaPts,
        trend: trendOf(approvalDeltaPts, "maior-e-melhor"),
        sparkline: approvalSparkline,
      },
      stakeholderCoverage: { coveredCount, totalCount: openOpportunities.length },
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Fila real de "Recomendações" de Meu Dia — religa `ApprovalsService.list()` (categoria
   * 'ia', pendentes) a dado real, sem criar agente novo (doc 12 §3 Fase 2). Volume real de
   * teste é baixo (fila de exceção) — N+1 para nome do registro relacionado e confiança do
   * run aceito no mesmo espírito já registrado em `ApprovalsService.list()`.
   */

  /**
   * Fase 4 do doc 20 — **a pauta do dia**, e o fim do "painel que lista".
   *
   * Quatro fontes reais, cada uma com um motivo que carrega o número que o produziu:
   * - **aprovação de IA pendente** — alguém precisa decidir, e a decisão destrava um efeito real;
   * - **tarefa vencida** — o prazo passou, e há quantos dias;
   * - **oportunidade parada** — há quantos dias sem contato registrado;
   * - **lacuna de funil** — sem próxima ação, sem data de fechamento, ou com a data vencida.
   *
   * O peso não é arbitrário: sai do próprio motivo (dias de atraso, dias parado), o que faz a
   * ordem ser explicável item a item. Uma pauta que ordena por um número que ninguém consegue
   * reconstruir é uma lista com aparência de prioridade.
   *
   * Tudo escopado ao viewer pelos serviços donos — `TasksService` e `OpportunitiesService` já
   * aplicam o recorte de perfil, e esta pauta nunca vê mais do que o vendedor veria na tela.
   */
  async getAgenda(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<TodayAgendaItemDto[]> {
    const [recomendacoes, tarefas, oportunidades, fuso] = await Promise.all([
      this.getRecommendations(tenantContext, viewerEmail).catch(() => []),
      // `listMyDay` devolve `{overdue, dueToday, generatedAt}`, não um array — só `overdue`
      // interessa à pauta: tarefa que vence HOJE ainda não está atrasada, e entrar na pauta
      // por prazo que ainda não passou seria criar urgência onde não há.
      this.tasks
        .listMyDay(tenantContext, viewerEmail)
        .then((r) => r.overdue)
        .catch(() => []),
      this.opportunities.list(tenantContext, viewerEmail).catch(() => []),
      this.opportunities.fusoDaOrganizacao(tenantContext),
    ]);

    const agora = Date.now();
    const itens: TodayAgendaItemDto[] = [
      ...this.agendaFromApprovals(recomendacoes as AgendaRecomendacao[]),
      ...this.agendaFromTasks(tarefas as AgendaTarefa[], agora),
      ...this.agendaFromOpportunities(
        oportunidades as AgendaOportunidade[],
        agora,
        diaDaOrganizacao(fuso),
      ),
    ];
    return itens.sort((a, b) => b.weight - a.weight).slice(0, 20);
  }

  /** Decisão pendente do humano — o item de maior peso, porque destrava um efeito real. */
  private agendaFromApprovals(recomendacoes: AgendaRecomendacao[]): TodayAgendaItemDto[] {
    return recomendacoes.map((r) => ({
      kind: "aprovacao" as const,
      title: r.title ?? "Sugestão de IA aguardando decisão",
      reason: "a IA propôs uma ação e ninguém decidiu ainda — decidir destrava o efeito real",
      weight: 1000,
      route: "/app/approvals",
      actionLabel: "Decidir",
      entityId: r.approvalId ?? null,
    }));
  }

  /** Tarefa vencida — o peso cresce com o atraso, então a ordem é explicável. */
  private agendaFromTasks(tarefas: AgendaTarefa[], agora: number): TodayAgendaItemDto[] {
    const itens: TodayAgendaItemDto[] = [];
    for (const t of tarefas) {
      if (!t.dueAt || t.status === "concluida") continue;
      const atraso = Math.floor((agora - new Date(t.dueAt).getTime()) / 86_400_000);
      if (atraso <= 0) continue;
      itens.push({
        kind: "tarefa_vencida",
        title: t.title,
        reason: `venceu há ${atraso} ${atraso === 1 ? "dia" : "dias"}`,
        weight: 500 + atraso,
        route: "/app/tasks",
        actionLabel: "Concluir",
        entityId: t.id,
      });
    }
    return itens;
  }

  /**
   * Oportunidade aberta: primeiro o tempo parado (sinal mais forte), e só quem não está parado
   * entra por lacuna de higiene — um item por oportunidade, nunca dois pela mesma coisa.
   */
  private agendaFromOpportunities(
    oportunidades: AgendaOportunidade[],
    agora: number,
    hoje: string,
  ): TodayAgendaItemDto[] {
    const itens: TodayAgendaItemDto[] = [];
    for (const o of oportunidades) {
      if (o.status && o.status !== "aberta") continue;
      const parada = o.lastContactAt
        ? Math.floor((agora - new Date(o.lastContactAt).getTime()) / 86_400_000)
        : null;
      if (parada !== null && parada >= 7) {
        itens.push({
          kind: "oportunidade_parada",
          title: o.name,
          reason: `${parada} dias sem contato registrado`,
          weight: 200 + parada,
          route: `/app/opportunities/${o.id}`,
          actionLabel: "Retomar",
          entityId: o.id,
        });
        continue;
      }
      const lacunas = this.pipelineGaps(o, hoje);
      if (lacunas.length > 0) {
        itens.push({
          kind: "lacuna_funil",
          title: o.name,
          reason: lacunas.join("; "),
          weight: 100 + lacunas.length,
          route: `/app/opportunities/${o.id}`,
          actionLabel: "Completar",
          entityId: o.id,
        });
      }
    }
    return itens;
  }

  private pipelineGaps(o: AgendaOportunidade, hoje: string): string[] {
    const lacunas: string[] = [];
    if (!o.nextAction || !String(o.nextAction).trim()) lacunas.push("sem próxima ação definida");
    if (!o.expectedCloseDate) lacunas.push("sem data prevista de fechamento");
    else if (diasDeAtrasoDoFechamento(o.expectedCloseDate, hoje) > 0)
      lacunas.push("data prevista de fechamento já venceu");
    return lacunas;
  }

  async getRecommendations(
    tenantContext: TenantContext,
    viewerEmail: string,
    approvalsList?: ReturnType<ApprovalsService["list"]>,
  ): Promise<TodayRecommendationDto[]> {
    const allApprovals = await (approvalsList ?? this.approvals.list(tenantContext, viewerEmail));
    const pending = allApprovals
      .filter((a) => a.category === "ia" && !a.viewerIsRequester)
      .flatMap((a) =>
        a.items.filter((item) => item.status === "pendente").map((item) => ({ approval: a, item })),
      );

    return Promise.all(
      pending.map(async ({ approval, item }) => {
        const payload = item.payload as {
          agentKey?: string;
          aiRunId?: string;
          actionArgs?: { title?: string };
        } | null;

        let confidence: number | null = null;
        if (payload?.aiRunId) {
          confidence = await this.aiRuns
            .findById(tenantContext, payload.aiRunId)
            .then((run) =>
              run.confidence !== null && run.confidence !== undefined
                ? Number(run.confidence)
                : null,
            )
            .catch(() => null);
        }

        let relatedOpportunityName: string | null = null;
        if (approval.relatedOpportunityId) {
          relatedOpportunityName = await this.opportunities
            .findById(tenantContext, viewerEmail, approval.relatedOpportunityId)
            .then((o) => o.name)
            .catch(() => null);
        }

        let relatedLeadName: string | null = null;
        if (approval.relatedLeadId) {
          relatedLeadName = await this.leads
            .findById(tenantContext, viewerEmail, approval.relatedLeadId)
            .then((l) => l.contactName ?? l.channelHandle)
            .catch(() => null);
        }

        return {
          approvalId: approval.id,
          itemId: item.id,
          title: item.label,
          reason: approval.evidence,
          agentKey: payload?.agentKey ?? null,
          confidence,
          actionLabel: payload?.actionArgs?.title ? "Criar tarefa" : "Ver detalhe",
          relatedOpportunityId: approval.relatedOpportunityId,
          relatedOpportunityName,
          relatedLeadId: approval.relatedLeadId,
          relatedLeadName,
          createdAt: new Date(approval.createdAt).toISOString(),
        };
      }),
    );
  }
}
