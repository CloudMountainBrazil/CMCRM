import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import { withTenant, type AccountHealthMetrics, type Database, type TenantContext } from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import { assessAccountHealth } from "../account-intelligence/account-health.js";
import { AnalyticsService } from "../analytics/analytics.service.js";
import { assessOpportunityRisk } from "../analytics/risk-assessment.js";
import { ApprovalsService } from "../approvals/approvals.service.js";
import { CalendarEventsService } from "../calendar-events/calendar-events.service.js";
import { CommunicationsService } from "../communications/communications.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { MeetingsService } from "../meetings/meetings.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { TodayBriefingService, type DailyBriefingDto } from "./today-briefing.service.js";
import { TodayPreferencesService, type MyDayPreferences } from "./today-preferences.service.js";
import {
  TodayService,
  type TodayMetricsDto,
  type TodayRecommendationDto,
} from "./today.service.js";

const DAY_MS = 86_400_000;

export interface TodayOverviewDto {
  role: {
    userId: string | null;
    isManager: boolean;
    profileSlug: string | null;
    teamMemberCount: number;
  };
  preferences: MyDayPreferences;
  pending: {
    approvals: Array<{
      id: string;
      category: string;
      categoryLabel: string;
      subject: string;
      pendingItems: number;
      totalItems: number;
      deadlineAt: string | null;
      overdue: boolean;
      requiredTierLevel: number | null;
      currentTierLevel: number | null;
      requestedByUserName: string | null;
      relatedOpportunityId: string | null;
      createdAt: string;
      /**
       * Itens pendentes — é o que torna a aprovação **decidível aqui** (critério de aceite do
       * §2: "aprovação de desconto aparece no Meu Dia e é decidida ali"). Sem eles, o bloco
       * seria só mais um lugar que manda o usuário para outra tela.
       */
      items: Array<{ id: string; label: string; status: string }>;
    }>;
    aiRecommendations: TodayRecommendationDto[];
    overdueTasks: Array<{
      id: string;
      title: string;
      dueAt: string | null;
      priority: string;
      companyId: string | null;
    }>;
    overdueClosings: Array<{
      id: string;
      name: string;
      value: number;
      expectedCloseDate: string | null;
      daysOverdue: number;
    }>;
    waitingCommunications: Array<{
      id: string;
      channel: string;
      contactName: string | null;
      lastMessageAt: string | null;
    }>;
    ambiguousLeads: Array<{ id: string; contactName: string | null; matches: number }>;
  };
  commercial: TodayMetricsDto & {
    originDistribution: Array<{ key: string; label: string; value: number }>;
    monthTarget: {
      label: string;
      targetValue: number;
      actualValue: number;
      attainmentRatio: number;
      status: string;
      unit: string;
    } | null;
  };
  briefing: DailyBriefingDto;
  focus: {
    opportunities: Array<{
      id: string;
      name: string;
      value: number;
      severity: string;
      why: string[];
    }>;
    accountsAtRisk: Array<{
      companyId: string;
      name: string;
      score: number;
      previousScore: number | null;
      delta: number | null;
      capturedOn: string;
      previousCapturedOn: string | null;
      topFactor: string | null;
    }>;
    /** `true` quando ainda não há dois dias de varredura — a tela DIZ isso em vez de fingir tendência. */
    riskSeriesIncomplete: boolean;
  };
  personalTargets: Array<{
    id: string;
    label: string;
    metricLabel: string;
    unit: string;
    targetValue: number;
    actualValue: number;
    attainmentRatio: number;
    status: string;
  }>;
  agenda: {
    meetings: Array<{ id: string; title: string; scheduledAt: string; status: string }>;
    calendarEvents: Array<{ id: string; title: string; startsAt: string; endsAt: string | null }>;
    tasks: Array<{
      id: string;
      title: string;
      dueAt: string | null;
      status: string;
      priority: string;
    }>;
  };
  team: {
    ranking: Array<{
      userId: string;
      name: string;
      openValue: number;
      wonValue12m: number;
      openCount: number;
    }>;
    interventions: Array<{ userId: string; name: string; reason: string }>;
  } | null;
  generatedAt: string;
}

const CATEGORY_LABEL: Record<string, string> = {
  ia: "Recomendação de IA",
  comerciais: "Desconto comercial",
  dados: "Dados",
  comunicacao: "Comunicação",
};

/**
 * **O endpoint agregador do Meu Dia** (doc 14 §2 Fase 6, escopo 2).
 *
 * O §2 é explícito sobre o problema: "hoje já são 7 hooks independentes; somando blocos vira
 * uma dezena de requisições — criar endpoint agregador, é a tela mais usada do CRM". Esta
 * classe é esse endpoint. Uma chamada devolve os 4 blocos inteiros.
 *
 * **Três correções de comportamento que o §2 pede pelo nome:**
 *
 * 1. **Aprovações de TODAS as categorias.** `TodayService` filtrava `category === "ia"` em dois
 *    lugares — a fila de desconto comercial (`comerciais`, com valor/alçada/prazo) simplesmente
 *    não existia para quem olhava o Meu Dia, embora fosse a aprovação com dinheiro em jogo.
 * 2. **Papel de verdade.** O Meu Dia rodava o mesmo código para vendedor e gestor: filtrava
 *    tudo por `ownerUserId === viewer` DEPOIS do recorte de visibilidade, então um gestor via
 *    apenas a própria carteira e nunca a da equipe. Agora quem gerencia equipe recebe o bloco
 *    de equipe (ranking + onde intervir), e o vendedor não.
 * 3. **Metas pessoais** (§2 ajuste 1 vindo da Fase 5): vêm já apuradas de
 *    `AnalyticsService.forecast` (`source === "pessoal"`, atingimento já corrigido pela direção
 *    da métrica) — **não são recalculadas aqui**, e entram pelo agregador em vez de virar a
 *    oitava requisição da tela.
 *
 * ⚠ Reuso, não recriação: risco de oportunidade continua vindo de `assessOpportunityRisk()`
 * (Fase 5) e a saúde de conta de `assessAccountHealth()` (esta fase) — o Meu Dia não tem regra
 * própria de risco.
 */
@Injectable()
export class TodayOverviewService {
  constructor(
    @Inject(KYSELY_DB) private readonly db: Kysely<Database>,
    @Inject(TodayService) private readonly today: TodayService,
    @Inject(TodayPreferencesService) private readonly preferences: TodayPreferencesService,
    @Inject(TodayBriefingService) private readonly briefing: TodayBriefingService,
    @Inject(ApprovalsService) private readonly approvals: ApprovalsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
    @Inject(CalendarEventsService) private readonly calendar: CalendarEventsService,
    @Inject(CommunicationsService) private readonly communications: CommunicationsService,
    @Inject(LeadsService) private readonly leads: LeadsService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
  ) {}

  async getOverview(tenantContext: TenantContext, viewerEmail: string): Promise<TodayOverviewDto> {
    const now = new Date();
    const viewer = await withTenant(this.db, tenantContext, async (trx) => {
      const row = await trx
        .selectFrom("users")
        .leftJoin("permission_profiles", "permission_profiles.id", "users.permission_profile_id")
        .select([
          "users.id",
          "users.role",
          "permission_profiles.slug as profileSlug",
          "permission_profiles.capabilities as capabilities",
        ])
        .where("users.email", "=", viewerEmail)
        .executeTakeFirst();
      if (!row)
        return {
          id: null as string | null,
          role: null as string | null,
          profileSlug: null as string | null,
          capabilities: [] as string[],
          teamMemberCount: 0,
        };
      const managed = await trx
        .selectFrom("users")
        .innerJoin("teams", "teams.id", "users.team_id")
        .select((eb) => eb.fn.countAll<string>().as("total"))
        .where("teams.manager_user_id", "=", row.id)
        .executeTakeFirst();
      return {
        id: row.id,
        role: row.role,
        profileSlug: row.profileSlug,
        capabilities: Array.isArray(row.capabilities) ? (row.capabilities as string[]) : [],
        teamMemberCount: Number(managed?.total ?? 0),
      };
    });

    /**
     * Quem é "gestor" para efeito de Meu Dia — **achado real do e2e desta fase**: a primeira
     * versão procurava `org_admin` entre os *slugs de perfil*, e ele não é um: `org_admin` é o
     * papel ESTRUTURAL em `users.role` (doc 01 §13.2), enquanto os perfis reais são
     * `gestor-comercial`, `diretor-comercial`, `executivo-comercial`, `pre-vendas`,
     * `visualizador`. O admin da organização caía como vendedor e não via o bloco de equipe.
     *
     * ⚠ `executivo-comercial` NÃO entra: no CMCRM ele é o vendedor com visão ampla, não quem
     * gerencia gente.
     */
    const isManager =
      viewer.role === "org_admin" ||
      viewer.teamMemberCount > 0 ||
      ["gestor-comercial", "diretor-comercial"].includes(viewer.profileSlug ?? "");

    /**
     * **Achado ALTO da revisão de segurança desta fase (A5).** "Ser gestor" decide o LAYOUT;
     * não pode decidir o ACESSO A DADO. O bloco de equipe entrega o mesmo conteúdo de
     * `GET /analytics/seller-activity`, que exige `reports.view` — e a revisão provou ao vivo
     * que um perfil customizado só com `business.write`, gerente de uma equipe, recebia 403 em
     * `/analytics/*` e mesmo assim via o ranking inteiro por aqui.
     *
     * A capacidade é a MESMA da tela canônica (`reports.view`), pela lição do §4.3 sobre trocar
     * guard por checagem no serviço: quem não a tem simplesmente não recebe o bloco — a tela
     * continua funcionando, sem o que ele não pode ver.
     */
    const canSeeTeamData =
      viewer.role === "org_admin" || viewer.capabilities.includes("reports.view");

    const [
      preferences,
      briefing,
      metrics,
      recommendations,
      approvals,
      myDayTasks,
      meetingsToday,
      calendarEvents,
      waitingCommunications,
      leads,
      forecast,
    ] = await Promise.all([
      viewer.id
        ? this.preferences.get(tenantContext, viewer.id)
        : Promise.resolve({ hiddenBlocks: [] }),
      viewer.id
        ? this.briefing.get(tenantContext, viewer.id)
        : Promise.resolve({
            lines: [],
            status: "sem_briefing" as const,
            generatedAt: null,
            runId: null,
            errorMessage: null,
          }),
      this.today.getMetrics(tenantContext, viewerEmail),
      this.today.getRecommendations(tenantContext, viewerEmail),
      this.approvals.list(tenantContext, viewerEmail),
      this.tasks.listMyDay(tenantContext, viewerEmail),
      this.meetings.listToday(tenantContext, viewerEmail),
      this.calendar.list(tenantContext, viewerEmail, {
        from: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
        to: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString(),
      }),
      this.communications.list(tenantContext, viewerEmail, { status: "aguardando_humano" }),
      this.leads.list(tenantContext, viewerEmail),
      // `AnalyticsService.forecast` recusa quem não tem `reports.view`; aqui isso não pode
      // derrubar a tela inteira — o Meu Dia continua, sem os indicadores de meta.
      this.analytics.forecast(tenantContext, viewerEmail).catch(() => []),
    ]);

    // ── Central de pendências: TODAS as categorias, não só 'ia' ────────────────────────────
    const pendingApprovals = approvals
      .filter((approval) => approval.status === "pendente" || approval.status === "parcial")
      .map((approval) => {
        const items = approval.items ?? [];
        const pendingItems = items.filter((item) => item.status === "pendente").length;
        return {
          id: approval.id,
          category: approval.category,
          categoryLabel: CATEGORY_LABEL[approval.category] ?? approval.category,
          subject: approval.subject,
          pendingItems,
          totalItems: items.length,
          deadlineAt: approval.deadlineAt ? new Date(approval.deadlineAt).toISOString() : null,
          overdue: approval.deadlineAt !== null && new Date(approval.deadlineAt) < now,
          requiredTierLevel: approval.requiredTierLevel ?? null,
          currentTierLevel: approval.currentTierLevel ?? null,
          requestedByUserName: approval.requestedByUserName ?? null,
          relatedOpportunityId: approval.relatedOpportunityId ?? null,
          createdAt: new Date(approval.createdAt).toISOString(),
          items: items
            .filter((item) => item.status === "pendente")
            .map((item) => ({ id: item.id, label: item.label, status: item.status })),
        };
      })
      .filter((approval) => approval.pendingItems > 0)
      .sort((a, b) => {
        if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
        return (a.deadlineAt ?? "9999").localeCompare(b.deadlineAt ?? "9999");
      });

    // `listMyDay` já devolve o recorte real do dia do usuário, separado em atrasadas e de hoje.
    const allMyDayTasks = [...myDayTasks.overdue, ...myDayTasks.dueToday];
    const overdueTasks = myDayTasks.overdue
      .filter((task) => task.status === "aberta")
      .map((task) => ({
        id: task.id,
        title: task.title,
        dueAt: task.dueAt ? new Date(task.dueAt).toISOString() : null,
        priority: task.priority,
        companyId: task.companyId ?? null,
      }));

    // ── Foco: as 3 oportunidades do dia, com o porquê vindo do motor da Fase 5 ─────────────
    const openOpportunities = await withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("opportunities")
        .select([
          "id",
          "name",
          "value",
          "risks",
          "next_action as nextAction",
          "expected_close_date as expectedCloseDate",
          "last_contact_at as lastContactAt",
          "owner_user_id as ownerUserId",
          "updated_at as updatedAt",
        ])
        .where("status", "=", "aberta");
      if (!isManager && viewer.id) builder = builder.where("owner_user_id", "=", viewer.id);
      return builder.limit(500).execute();
    });

    const scored = openOpportunities
      .map((opportunity) => {
        const verdict = assessOpportunityRisk(
          {
            risks: (opportunity.risks as string[] | null) ?? [],
            nextAction: opportunity.nextAction,
            expectedCloseDate: opportunity.expectedCloseDate,
            value: opportunity.value,
            daysInStage: Math.floor(
              (now.getTime() - new Date(opportunity.updatedAt).getTime()) / DAY_MS,
            ),
            lastContactAt: opportunity.lastContactAt,
            ownerUserId: opportunity.ownerUserId,
          },
          now,
        );
        return { opportunity, verdict };
      })
      .sort(
        (a, b) =>
          b.verdict.score - a.verdict.score ||
          Number(b.opportunity.value ?? 0) - Number(a.opportunity.value ?? 0),
      );

    const overdueClosings = openOpportunities
      .filter((o) => o.expectedCloseDate !== null && new Date(o.expectedCloseDate) < now)
      .map((o) => ({
        id: o.id,
        name: o.name,
        value: Number(o.value ?? 0),
        expectedCloseDate: o.expectedCloseDate ? String(o.expectedCloseDate).slice(0, 10) : null,
        daysOverdue: Math.floor(
          (now.getTime() - new Date(o.expectedCloseDate as unknown as string).getTime()) / DAY_MS,
        ),
      }))
      .sort((a, b) => b.daysOverdue - a.daysOverdue)
      .slice(0, 10);

    const accountsAtRisk = await this.readAccountsAtRisk(tenantContext);

    // ── Distribuição por origem (pizza) ────────────────────────────────────────────────────
    const originRows = await withTenant(this.db, tenantContext, async (trx) => {
      let builder = trx
        .selectFrom("opportunities")
        .select((eb) => ["origin", eb.fn.countAll<string>().as("total")])
        .where("status", "=", "aberta");
      if (!isManager && viewer.id) builder = builder.where("owner_user_id", "=", viewer.id);
      return builder.groupBy("origin").execute();
    });

    const personalTargets = forecast
      .filter((target) => target.source === "pessoal")
      .map((target) => ({
        id: target.id,
        label: target.label ?? target.metricLabel,
        metricLabel: target.metricLabel,
        unit: target.unit,
        targetValue: Number(target.targetValue ?? 0),
        actualValue: Number(target.actualValue ?? 0),
        attainmentRatio: Number(target.attainmentRatio ?? 0),
        status: target.status,
      }));

    const orgTarget = forecast.find(
      (target) => target.source !== "pessoal" && target.targetType === "organizacao",
    );

    return {
      role: {
        userId: viewer.id,
        isManager,
        profileSlug: viewer.profileSlug,
        teamMemberCount: viewer.teamMemberCount,
      },
      preferences,
      pending: {
        approvals: pendingApprovals,
        aiRecommendations: recommendations,
        overdueTasks,
        overdueClosings,
        waitingCommunications: waitingCommunications.slice(0, 10).map((communication) => ({
          id: communication.id,
          channel: communication.channel,
          contactName: communication.contactName ?? null,
          lastMessageAt: communication.lastMessageAt
            ? new Date(communication.lastMessageAt).toISOString()
            : null,
        })),
        ambiguousLeads: leads
          .filter((lead) => ambiguousCount(lead) > 0)
          .slice(0, 10)
          .map((lead) => ({
            id: lead.id,
            contactName: lead.contactName ?? null,
            matches: ambiguousCount(lead),
          })),
      },
      commercial: {
        ...metrics,
        originDistribution: originRows.map((row) => ({
          key: row.origin ?? "sem_origem",
          label: row.origin ?? "Sem origem",
          value: Number(row.total),
        })),
        monthTarget: orgTarget
          ? {
              label: orgTarget.label ?? orgTarget.metricLabel,
              targetValue: Number(orgTarget.targetValue ?? 0),
              actualValue: Number(orgTarget.actualValue ?? 0),
              attainmentRatio: Number(orgTarget.attainmentRatio ?? 0),
              status: orgTarget.status,
              unit: orgTarget.unit,
            }
          : null,
      },
      briefing,
      focus: {
        opportunities: scored.slice(0, 3).map(({ opportunity, verdict }) => ({
          id: opportunity.id,
          name: opportunity.name,
          value: Number(opportunity.value ?? 0),
          severity: verdict.severity,
          why: verdict.factors.map((factor) => factor.label),
        })),
        accountsAtRisk: accountsAtRisk.rows,
        riskSeriesIncomplete: accountsAtRisk.incomplete,
      },
      personalTargets,
      agenda: {
        meetings: meetingsToday.map((meeting) => ({
          id: meeting.id,
          title: meeting.title,
          scheduledAt: new Date(meeting.scheduledAt).toISOString(),
          status: meeting.status,
        })),
        calendarEvents: calendarEvents.slice(0, 10).map((event) => ({
          id: event.id,
          title: event.title,
          startsAt: new Date(event.startsAt).toISOString(),
          endsAt: event.endsAt ? new Date(event.endsAt).toISOString() : null,
        })),
        tasks: allMyDayTasks.slice(0, 15).map((task) => ({
          id: task.id,
          title: task.title,
          dueAt: task.dueAt ? new Date(task.dueAt).toISOString() : null,
          status: task.status,
          priority: task.priority,
        })),
      },
      team:
        isManager && canSeeTeamData ? await this.buildTeamBlock(tenantContext, viewer.id) : null,
      generatedAt: now.toISOString(),
    };
  }

  /**
   * Contas cujo health score CAIU (§2 escopo 2, bloco "foco e contas em risco").
   *
   * ⚠ O score não está gravado: `account_health_snapshots` guarda contadores brutos e o
   * veredito sai de `assessAccountHealth()` na leitura — os dois dias comparados passam pela
   * MESMA regra, sempre. Enquanto houver menos de dois dias de varredura, `incomplete` é
   * `true` e a tela diz que a série ainda não tem passado, em vez de inventar tendência.
   */
  private async readAccountsAtRisk(tenantContext: TenantContext) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const days = await trx
        .selectFrom("account_health_snapshots")
        .select("captured_on as capturedOn")
        .distinct()
        .orderBy("captured_on", "desc")
        .limit(2)
        .execute();
      if (days.length === 0) return { rows: [], incomplete: true };

      const latestDay = String(days[0]!.capturedOn).slice(0, 10);
      const previousDay = days[1] ? String(days[1]!.capturedOn).slice(0, 10) : null;

      const rows = await trx
        .selectFrom("account_health_snapshots")
        .innerJoin("companies", "companies.id", "account_health_snapshots.company_id")
        .select([
          "account_health_snapshots.company_id as companyId",
          "companies.name",
          "account_health_snapshots.captured_on as capturedOn",
          "account_health_snapshots.metrics",
        ])
        .where(
          previousDay
            ? sql<boolean>`account_health_snapshots.captured_on in (${latestDay}::date, ${previousDay}::date)`
            : sql<boolean>`account_health_snapshots.captured_on = ${latestDay}::date`,
        )
        .execute();

      const byCompany = new Map<string, { name: string; latest?: unknown; previous?: unknown }>();
      for (const row of rows) {
        const entry = byCompany.get(row.companyId) ?? { name: row.name };
        const day = String(row.capturedOn).slice(0, 10);
        if (day === latestDay) entry.latest = row.metrics;
        else entry.previous = row.metrics;
        byCompany.set(row.companyId, entry);
      }

      const evaluated = Array.from(byCompany, ([companyId, entry]) => {
        const latest = entry.latest
          ? assessAccountHealth(entry.latest as AccountHealthMetrics)
          : null;
        const previous = entry.previous
          ? assessAccountHealth(entry.previous as AccountHealthMetrics)
          : null;
        if (!latest) return null;
        return {
          companyId,
          name: entry.name,
          score: latest.score,
          previousScore: previous?.score ?? null,
          delta: previous ? latest.score - previous.score : null,
          capturedOn: latestDay,
          previousCapturedOn: previousDay,
          topFactor: latest.factors[0]?.label ?? null,
        };
      }).filter((row): row is NonNullable<typeof row> => row !== null);

      const dropped = evaluated
        .filter((row) => row.delta !== null && row.delta < 0)
        .sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0));

      // Sem série comparável ainda: mostra as contas com pior score atual, dizendo que é foto.
      const fallback = evaluated.sort((a, b) => a.score - b.score);

      return {
        rows: (dropped.length > 0 ? dropped : fallback).slice(0, 5),
        incomplete: previousDay === null,
      };
    });
  }

  /** Bloco exclusivo do gestor: ranking da equipe e onde intervir. */
  private async buildTeamBlock(tenantContext: TenantContext, viewerUserId: string | null) {
    return withTenant(this.db, tenantContext, async (trx) => {
      const members = await trx
        .selectFrom("users")
        .leftJoin("teams", "teams.id", "users.team_id")
        .select(["users.id", "users.name"])
        .where("users.status", "=", "ativo")
        .where((eb) =>
          viewerUserId
            ? eb.or([
                eb("teams.manager_user_id", "=", viewerUserId),
                eb("users.id", "=", viewerUserId),
              ])
            : eb.val(true),
        )
        .execute();

      const memberIds = members.map((member) => member.id);
      if (memberIds.length === 0) return { ranking: [], interventions: [] };

      const opportunities = await trx
        .selectFrom("opportunities")
        .select([
          "owner_user_id as ownerUserId",
          "status",
          "value",
          "next_action as nextAction",
          "updated_at as updatedAt",
        ])
        .where("owner_user_id", "in", memberIds)
        .execute();

      const ranking = members
        .map((member) => {
          const mine = opportunities.filter((row) => row.ownerUserId === member.id);
          const open = mine.filter((row) => row.status === "aberta");
          return {
            userId: member.id,
            name: member.name,
            openValue: open.reduce((sum, row) => sum + Number(row.value ?? 0), 0),
            openCount: open.length,
            wonValue12m: mine
              .filter(
                (row) =>
                  row.status === "ganha" &&
                  new Date(row.updatedAt).getTime() >= Date.now() - 365 * DAY_MS,
              )
              .reduce((sum, row) => sum + Number(row.value ?? 0), 0),
          };
        })
        .sort((a, b) => b.wonValue12m - a.wonValue12m || b.openValue - a.openValue);

      const interventions = members
        .map((member) => {
          const open = opportunities.filter(
            (row) => row.ownerUserId === member.id && row.status === "aberta",
          );
          const withoutNextAction = open.filter((row) => !row.nextAction).length;
          const stale = open.filter(
            (row) => Date.now() - new Date(row.updatedAt).getTime() >= 21 * DAY_MS,
          ).length;
          const reasons: string[] = [];
          if (withoutNextAction > 0) reasons.push(`${withoutNextAction} sem próxima ação`);
          if (stale > 0) reasons.push(`${stale} parada(s) há mais de 21 dias`);
          if (open.length === 0) reasons.push("nenhuma oportunidade aberta");
          return reasons.length > 0
            ? { userId: member.id, name: member.name, reason: reasons.join(" · ") }
            : null;
        })
        .filter((row): row is { userId: string; name: string; reason: string } => row !== null);

      return { ranking, interventions };
    });
  }
}

/**
 * `leads.ambiguousMatches` é opcional no DTO e nem toda listagem o preenche — contar aqui
 * evita que a central de pendências quebre com `undefined` quando a origem muda de forma.
 */
function ambiguousCount(lead: unknown): number {
  const matches = (lead as { ambiguousMatches?: unknown }).ambiguousMatches;
  return Array.isArray(matches) ? matches.length : 0;
}
