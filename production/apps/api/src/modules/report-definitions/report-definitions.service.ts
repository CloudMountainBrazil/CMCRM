import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { toDateOnly } from "../../common/date-only.js";
import type { Kysely } from "kysely";
import {
  diaNoFuso,
  fimDoPeriodo,
  inicioDoPeriodo,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { isOwnRowsProfile } from "../permissions/row-scope.js";
import { AnalyticsService, type WinRateBucketDto } from "../analytics/analytics.service.js";
import { OpportunitiesService } from "../opportunities/opportunities.service.js";
import { opportunityOriginLabel } from "../opportunities/dto/opportunity-origins.js";
import type { CreateReportDefinitionDto } from "./dto/create-report-definition.dto.js";
import {
  isCustomFieldReportDimension,
  METRIC_COMPAT,
  parseCustomFieldReportDimensionId,
  type CustomFieldReportDimension,
  type ReportChartType,
  type ReportDataDto,
  type ReportDimension,
  type ReportMetric,
  type ReportSlice,
} from "./report-metrics.js";

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

const DETAIL_COLUMNS = [
  "report_definitions.id",
  "report_definitions.name",
  "report_definitions.metric",
  "report_definitions.dimension",
  "report_definitions.chart_type as chartType",
  "report_definitions.period_start as periodStart",
  "report_definitions.period_end as periodEnd",
  "report_definitions.created_by_user_id as createdByUserId",
  "creator.name as createdByName",
  "report_definitions.created_at as createdAt",
] as const;

interface ExecuteParams {
  metric: ReportMetric;
  dimension?: ReportDimension | CustomFieldReportDimension;
  chartType: ReportChartType;
  periodStart?: string | null;
  periodEnd?: string | null;
}

/**
 * Dona de `report_definitions` (doc 12 §3 Fase 19, Parte A — motor de relatórios manual).
 * SISTEMA SEPARADO da Análise de IA (`AiAnalysisService`, decisão real registrada na Fase 14
 * Tema 6, não revisitar sem novo pedido explícito). Nunca faz SELECT direto nas tabelas de
 * negócio — sempre via `AnalyticsService`/`OpportunitiesService` já reais (Fase 18), mesma
 * disciplina de `analytics.service.ts`. Visibilidade org-wide (mesmo padrão de
 * `report_definitions`/`sales_targets` na parte de LEITURA): qualquer usuário autenticado
 * lista/reexecuta/remove — não é dado sensível por perfil, é uma visão compartilhada de
 * relatório já reaproveitando o recorte de escopo que `AnalyticsService` já aplica via
 * `viewerEmail`.
 */
@Injectable()
export class ReportDefinitionsService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(OpportunitiesService) private readonly opportunities: OpportunitiesService,
  ) {}

  /**
   * U-CRMB-22 FECHO: dimensão `custom:<field_definition_id>` só é aceita por `pipeline_value`
   * (decisão de escopo, ver docstring de `AnalyticsService.distributionByCustomField`) — a
   * existência real do id (pertence a esta organização, é do `entityType` certo, está ativo)
   * NÃO é checada aqui (este método não tem `trx`/tenant); fica para
   * `AnalyticsService.distributionByCustomField` → `CustomFieldValuesService.
   * loadActiveValueLabelsForEntities`, chamado em `execute()` — recusa com 400 lá, nunca
   * silenciosamente aqui.
   */
  private validate(params: ExecuteParams): void {
    const compat = METRIC_COMPAT[params.metric];
    const dimension = params.dimension ?? compat.defaultDimension;
    if (isCustomFieldReportDimension(dimension)) {
      if (params.metric !== "pipeline_value") {
        throw new BadRequestException(
          `métrica '${params.metric}' não aceita dimensão de campo personalizado`,
        );
      }
    } else if (!compat.dimensions.includes(dimension)) {
      throw new BadRequestException(
        `métrica '${params.metric}' não aceita a dimensão '${dimension}'`,
      );
    }
    if (!compat.chartTypes.includes(params.chartType)) {
      throw new BadRequestException(
        `métrica '${params.metric}' não aceita o tipo de gráfico '${params.chartType}'`,
      );
    }
    if (compat.requiresPeriod && (!params.periodStart || !params.periodEnd)) {
      throw new BadRequestException(
        `métrica '${params.metric}' exige período (periodStart/periodEnd)`,
      );
    }
  }

  async list(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("report_definitions")
        .leftJoin("users as creator", "creator.id", "report_definitions.created_by_user_id")
        .select(DETAIL_COLUMNS)
        .orderBy("report_definitions.created_at", "desc")
        .execute(),
    );
  }

  async create(tenantContext: TenantContext, viewerEmail: string, dto: CreateReportDefinitionDto) {
    this.validate(dto);
    return withTenant(this.db, tenantContext, async (trx) => {
      const actor = await trx
        .selectFrom("users")
        .select(["id"])
        .where("email", "=", viewerEmail)
        .executeTakeFirst();
      const inserted = await trx
        .insertInto("report_definitions")
        .values({
          organization_id: tenantContext.organizationId,
          created_by_user_id: actor?.id ?? null,
          name: dto.name,
          metric: dto.metric,
          dimension: dto.dimension ?? null,
          chart_type: dto.chartType,
          period_start: dto.periodStart ?? null,
          period_end: dto.periodEnd ?? null,
        })
        .returning(["id"])
        .executeTakeFirstOrThrow();

      return trx
        .selectFrom("report_definitions")
        .leftJoin("users as creator", "creator.id", "report_definitions.created_by_user_id")
        .select(DETAIL_COLUMNS)
        .where("report_definitions.id", "=", inserted.id)
        .executeTakeFirstOrThrow();
    });
  }

  /**
   * Achado de segurança (revisão pós-implementação, Fase 19): remoção sem checagem de dono
   * permitiria qualquer usuário autenticado apagar relatório salvo por outro — corrigido
   * restringindo a quem criou o relatório ou a Administrador/Executivo Comercial, mesmo
   * corte de permissão já usado por `SalesTargetWriteGuard` (Fase 18) para o caso de escrita
   * top-down, aqui aplicado como checagem de dono OU admin (não só admin, porque o próprio
   * usuário deve poder remover o que salvou).
   */
  async remove(tenantContext: TenantContext, viewerEmail: string, id: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const definition = await trx
        .selectFrom("report_definitions")
        .select(["created_by_user_id as createdByUserId"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!definition) throw new NotFoundException("relatório não encontrado");

      const actor = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select(["users.id", "users.role", "permission_profiles.slug as profileSlug"])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      const isOwner = actor?.id != null && definition.createdByUserId === actor.id;
      // CRM-B2: Executivo e Visualizador só mexem no PRÓPRIO; o alheio responde 404, igual ao inexistente.
      if (!isOwner && actor && isOwnRowsProfile(actor)) {
        throw new NotFoundException("relatório não encontrado");
      }
      const isAdmin = actor?.role === "org_admin" || actor?.profileSlug === "executivo-comercial";
      if (!isOwner && !isAdmin) {
        throw new ForbiddenException(
          "remoção restrita a quem criou o relatório ou a Administrador/Executivo Comercial",
        );
      }

      const deleted = await trx
        .deleteFrom("report_definitions")
        .where("id", "=", id)
        .returning(["id"])
        .executeTakeFirst();
      if (!deleted) throw new NotFoundException("relatório não encontrado");
    });
  }

  async getData(
    tenantContext: TenantContext,
    viewerEmail: string,
    id: string,
  ): Promise<ReportDataDto> {
    const definition = await withTenant(this.db, tenantContext, (trx) =>
      trx
        .selectFrom("report_definitions")
        .select([
          "metric",
          "dimension",
          "chart_type as chartType",
          "period_start as periodStart",
          "period_end as periodEnd",
        ])
        .where("id", "=", id)
        .executeTakeFirst(),
    );
    if (!definition) throw new NotFoundException("relatório não encontrado");
    return this.execute(tenantContext, viewerEmail, {
      metric: definition.metric as ReportMetric,
      dimension: (definition.dimension as ReportDimension | null) ?? undefined,
      chartType: definition.chartType as ReportChartType,
      periodStart: definition.periodStart ? toDateOnly(definition.periodStart) : null,
      periodEnd: definition.periodEnd ? toDateOnly(definition.periodEnd) : null,
    });
  }

  /** Preview real ANTES de salvar (mesma execução, sem persistir) — usuário vê o gráfico montado antes de decidir dar nome e salvar. */
  async preview(
    tenantContext: TenantContext,
    viewerEmail: string,
    dto: CreateReportDefinitionDto,
  ): Promise<ReportDataDto> {
    return this.execute(tenantContext, viewerEmail, dto);
  }

  private async execute(
    tenantContext: TenantContext,
    viewerEmail: string,
    params: ExecuteParams,
  ): Promise<ReportDataDto> {
    this.validate(params);
    const dimension = params.dimension ?? METRIC_COMPAT[params.metric].defaultDimension;

    if (params.metric === "pipeline_value") {
      // U-CRMB-22 FECHO: dimensão de campo personalizado — `validate()` já garantiu que só
      // chega aqui para `pipeline_value`. Caminho PRÓPRIO (não entra no
      // `distributionByDimension` nativo abaixo), via `AnalyticsService.
      // distributionByCustomField` (recusa 400 se o id não for ATIVO/desta organização/deste
      // entityType — ver lá).
      if (isCustomFieldReportDimension(dimension)) {
        const fieldDefinitionId = parseCustomFieldReportDimensionId(dimension)!;
        const customDistribution = await this.analytics.distributionByCustomField(
          tenantContext,
          viewerEmail,
          fieldDefinitionId,
        );
        const slices: ReportSlice[] = customDistribution.map((d) => ({
          key: d.key,
          label: d.label,
          value: round1(d.value),
        }));
        return {
          chartType: params.chartType,
          slices,
          table: {
            columns: ["Dimensão", "Valor (R$)"],
            rows: slices.map((s) => [s.label, s.value]),
          },
        };
      }

      const overview = await this.analytics.pipelineOverview(tenantContext, viewerEmail);
      const distributionByDimension: Record<string, typeof overview.distributionByStage> = {
        estagio: overview.distributionByStage,
        origem: overview.distributionByOrigin,
        equipe: overview.distributionByTeam,
        vendedor: overview.distributionBySeller,
        vertical: overview.distributionByVertical,
        subvertical: overview.distributionBySubvertical,
      };
      const distribution = distributionByDimension[dimension] ?? overview.distributionByStage;
      const slices: ReportSlice[] = distribution.map((d) => ({
        key: d.key,
        label: d.label,
        value: round1(d.value),
      }));
      return {
        chartType: params.chartType,
        slices,
        table: { columns: ["Dimensão", "Valor (R$)"], rows: slices.map((s) => [s.label, s.value]) },
      };
    }

    if (params.metric === "win_rate") {
      const closing = await this.analytics.closingMetrics(
        tenantContext,
        viewerEmail,
        params.periodStart ?? undefined,
        params.periodEnd ?? undefined,
      );
      if (dimension === "geral") {
        const winRatePct = closing.winRate !== null ? round1(closing.winRate * 100) : 0;
        const slices: ReportSlice[] = [
          { key: "geral", label: "Win rate geral", value: winRatePct },
        ];
        return {
          chartType: params.chartType,
          slices,
          table: {
            columns: ["Métrica", "Valor"],
            rows: [
              ["Ganhas", closing.wonCount],
              ["Perdidas", closing.lostCount],
              ["Win rate", closing.winRate !== null ? `${winRatePct}%` : "—"],
            ],
          },
        };
      }
      const porDimensao: Record<string, { coluna: string; buckets: WinRateBucketDto[] }> = {
        vendedor: { coluna: "Vendedor", buckets: closing.winRateBySeller },
        vertical: { coluna: "Vertical", buckets: closing.winRateByVertical },
        subvertical: { coluna: "Subvertical", buckets: closing.winRateBySubvertical },
      };
      const { coluna, buckets } = porDimensao[dimension] ?? {
        coluna: "Origem",
        buckets: closing.winRateByOrigin,
      };
      const slices: ReportSlice[] = buckets.map((b) => ({
        key: b.key,
        label: b.label,
        value: round1(b.winRate * 100),
      }));
      return {
        chartType: params.chartType,
        slices,
        table: {
          columns: [coluna, "Ganhas", "Perdidas", "Win rate"],
          rows: buckets.map((b) => [b.label, b.won, b.lost, `${round1(b.winRate * 100)}%`]),
        },
      };
    }

    if (params.metric === "sales_cycle_days") {
      const closing = await this.analytics.closingMetrics(
        tenantContext,
        viewerEmail,
        params.periodStart ?? undefined,
        params.periodEnd ?? undefined,
      );
      const slices: ReportSlice[] = [
        {
          key: "ganho",
          label: "Ciclo médio (ganho)",
          value: closing.avgCycleDaysWon !== null ? round1(closing.avgCycleDaysWon) : 0,
        },
        {
          key: "perdido",
          label: "Ciclo médio (perdido)",
          value: closing.avgCycleDaysLost !== null ? round1(closing.avgCycleDaysLost) : 0,
        },
      ];
      return {
        chartType: params.chartType,
        slices,
        table: { columns: ["Grupo", "Dias"], rows: slices.map((s) => [s.label, s.value]) },
      };
    }

    if (params.metric === "seller_activity") {
      const rows = await this.analytics.sellerActivity(
        tenantContext,
        viewerEmail,
        params.periodStart ?? undefined,
        params.periodEnd ?? undefined,
      );
      return {
        chartType: params.chartType,
        series: [
          {
            key: "reunioes",
            label: "Reuniões",
            points: rows.map((r) => ({ x: r.sellerName, y: r.meetingsCount })),
          },
          {
            key: "tarefas",
            label: "Tarefas concluídas",
            points: rows.map((r) => ({ x: r.sellerName, y: r.tasksCompletedCount })),
          },
          {
            key: "comunicacoes",
            label: "Comunicações",
            points: rows.map((r) => ({ x: r.sellerName, y: r.communicationsCount })),
          },
        ],
        table: {
          columns: ["Vendedor", "Reuniões", "Tarefas concluídas", "Comunicações"],
          rows: rows.map((r) => [
            r.sellerName,
            r.meetingsCount,
            r.tasksCompletedCount,
            r.communicationsCount,
          ]),
        },
      };
    }

    if (params.metric === "lead_origin_performance") {
      const rows = await this.analytics.leadOriginPerformance(tenantContext, viewerEmail);
      const slices: ReportSlice[] = rows.map((r) => ({
        key: r.origin,
        label: opportunityOriginLabel(r.origin) ?? r.origin,
        value: round1(r.conversionRate * 100),
      }));
      return {
        chartType: params.chartType,
        slices,
        table: {
          columns: ["Origem", "Leads", "Convertidos", "Taxa de conversão", "Receita ganha (R$)"],
          rows: rows.map((r) => [
            opportunityOriginLabel(r.origin) ?? r.origin,
            r.leadsCount,
            r.convertedCount,
            `${round1(r.conversionRate * 100)}%`,
            round1(r.wonValue),
          ]),
        },
      };
    }

    // win_rate_trend — única agregação nova desta fase (bucket mensal real dentro do período
    // informado, `params.periodStart`/`params.periodEnd` já validados como obrigatórios em
    // `validate()`). Reaproveita `OpportunitiesService.listClosed()` (já real, Fase 18) — nunca
    // um SELECT novo direto em `opportunities`.
    const allClosed = await this.opportunities.listClosed(tenantContext, viewerEmail);
    const fuso = await this.opportunities.fusoDaOrganizacao(tenantContext);
    const start = inicioDoPeriodo(params.periodStart as string, fuso);
    const end = fimDoPeriodo(params.periodEnd as string, fuso);
    const inPeriod = allClosed.filter((o) => {
      const closedAt = new Date(o.closedAt);
      return closedAt >= start && closedAt <= end;
    });

    const buckets = new Map<string, { won: number; lost: number }>();
    for (const o of inPeriod) {
      const closedAt = new Date(o.closedAt);
      const bucketKey = diaNoFuso(closedAt, fuso).slice(0, 7);
      const bucket = buckets.get(bucketKey) ?? { won: 0, lost: 0 };
      if (o.stageType === "ganha") bucket.won += 1;
      else if (o.stageType === "perdida") bucket.lost += 1;
      buckets.set(bucketKey, bucket);
    }
    const sortedKeys = [...buckets.keys()].sort();
    const points = sortedKeys.map((key) => {
      const bucket = buckets.get(key)!;
      const total = bucket.won + bucket.lost;
      const winRate = total > 0 ? bucket.won / total : 0;
      return { key, won: bucket.won, lost: bucket.lost, winRate };
    });

    return {
      chartType: params.chartType,
      series: [
        {
          key: "win_rate",
          label: "Win rate",
          points: points.map((p) => ({ x: p.key, y: round1(p.winRate * 100) })),
        },
      ],
      table: {
        columns: ["Mês", "Ganhas", "Perdidas", "Win rate"],
        rows: points.map((p) => [p.key, p.won, p.lost, `${round1(p.winRate * 100)}%`]),
      },
    };
  }
}
