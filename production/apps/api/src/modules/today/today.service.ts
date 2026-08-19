import { Inject, Injectable } from "@nestjs/common";
import type { Kysely } from "kysely";
import { withTenant, type Database, type TenantContext } from "db";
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

export interface TodayTrendMetric {
  value: number;
  deltaPct?: number;
  deltaPts?: number;
  /**
   * Direção SEMÂNTICA da variação (boa/ruim para este indicador), nunca o sinal do número —
   * em "tempo médio de resposta", cair é `positivo`.
   *
   * `neutro` (Fase 1 do doc 19) é o estado de **sem base de comparação**: o indicador existe
   * mas não há variação apurada. Antes só havia `positivo`/`negativo`, então um painel sem
   * histórico era obrigado a afirmar uma direção que ninguém mediu.
   */
  trend: "positivo" | "negativo" | "neutro";
  sparkline: number[];
}

export interface TodayMetricsDto {
  pipelineOwned: TodayTrendMetric & { currency: "BRL"; funnel: PipelineFunnelStageDto[] };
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

const SPARK_DAYS = 7;

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function lastNDayKeys(n: number): string[] {
  const keys: string[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - i);
    keys.push(dayKey(d));
  }
  return keys;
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
  ) {}

  /** Mesmo padrão de `resolveViewer`/`resolveActor` já duplicado em todo módulo do sistema (`tenantContext.userId` é o `sub` do Keycloak, não `users.id`). */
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

  async getMetrics(tenantContext: TenantContext, viewerEmail: string): Promise<TodayMetricsDto> {
    const userId = await this.resolveViewerId(tenantContext, viewerEmail);
    const dayKeys = lastNDayKeys(SPARK_DAYS);
    const cutoffStart = new Date(`${dayKeys[0]}T00:00:00.000Z`);
    const previousWindowStart = new Date(cutoffStart.getTime() - SPARK_DAYS * 86_400_000);

    const [allOpportunities, responseSamples, allApprovals, decisionMakerCompanyIds, allPipelines] =
      await Promise.all([
        this.opportunities.list(tenantContext, viewerEmail),
        this.communications.getResponseTimeSamples(tenantContext, viewerEmail),
        this.approvals.list(tenantContext, viewerEmail),
        this.people.listCompanyIdsWithDecisionMaker(tenantContext),
        this.pipelines.list(tenantContext),
      ]);

    // --- Pipeline sob sua responsabilidade ---
    const ownedOpen = allOpportunities.filter(
      (o) => o.status === "aberta" && o.ownerUserId === userId,
    );
    const pipelineValue = ownedOpen.reduce((sum, o) => sum + Number(o.value), 0);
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
        .reduce((sum, o) => sum + Number(o.value), 0);
    });
    const pipelineFirst = pipelineSparkline[0] ?? 0;
    const pipelineDeltaPct =
      pipelineFirst > 0
        ? Math.round(((pipelineValue - pipelineFirst) / pipelineFirst) * 100)
        : undefined;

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
    const responseDeltaPct =
      previousAvgResponseHours && previousAvgResponseHours > 0
        ? Math.round(
            ((avgResponseHours - previousAvgResponseHours) / previousAvgResponseHours) * 100,
          )
        : undefined;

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
    const approvalDeltaPts =
      previousApprovalRate !== undefined ? currentApprovalRate - previousApprovalRate : undefined;

    // --- Cobertura de stakeholders ---
    const openOpportunities = allOpportunities.filter((o) => o.status === "aberta");
    const coveredCount = openOpportunities.filter((o) =>
      decisionMakerCompanyIds.has(o.companyId),
    ).length;

    return {
      pipelineOwned: {
        value: pipelineValue,
        currency: "BRL",
        deltaPct: pipelineDeltaPct,
        trend: (pipelineDeltaPct ?? 0) >= 0 ? "positivo" : "negativo",
        sparkline: pipelineSparkline,
        funnel: pipelineFunnel,
      },
      avgResponseTimeHours: {
        value: Math.round(avgResponseHours * 10) / 10,
        deltaPct: responseDeltaPct,
        // menor tempo de resposta é melhor — delta negativo (caiu) é "positivo" (bom).
        trend: (responseDeltaPct ?? 0) <= 0 ? "positivo" : "negativo",
        sparkline: responseSparkline.map((v) => Math.round(v * 10) / 10),
      },
      aiRecommendationApprovalRate: {
        value: currentApprovalRate,
        deltaPts: approvalDeltaPts,
        trend: (approvalDeltaPts ?? 0) >= 0 ? "positivo" : "negativo",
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
  async getRecommendations(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<TodayRecommendationDto[]> {
    const allApprovals = await this.approvals.list(tenantContext, viewerEmail);
    const pending = allApprovals
      .filter((a) => a.category === "ia")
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
