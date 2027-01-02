import { Inject, Injectable, Logger } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import {
  closingDates,
  fusoDaOrganizacao,
  diaDaOrganizacao,
  diasDeAtrasoDoFechamento,
  withTenant,
  type AccountHealthMetrics,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  resolveOpportunityScopeCondition,
  resolveOpportunityViewer,
} from "../permissions/opportunity-scope.js";
import { resolveOwnerRowCondition } from "../permissions/row-scope.js";
import {
  cbsIbsNaoFechaNoBanco,
  divergenciasDeCbsIbs,
  type CbsIbs,
} from "../presales-inbound/inbound-contract.js";
import {
  assessAccountHealth,
  type AccountHealthSeverity,
} from "../account-intelligence/account-health.js";
import { AnalyticsService, toDateOnly } from "../analytics/analytics.service.js";
import { assessOpportunityRisk } from "../analytics/risk-assessment.js";
import { ApprovalsService } from "../approvals/approvals.service.js";
import { CalendarEventsService } from "../calendar-events/calendar-events.service.js";
import { CommunicationsService } from "../communications/communications.service.js";
import { LeadsService } from "../leads/leads.service.js";
import { MeetingsService } from "../meetings/meetings.service.js";
import { opportunityOriginLabel } from "../opportunities/dto/opportunity-origins.js";
import { OpportunityMessagingService } from "../opportunity-messaging/opportunity-messaging.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { TodayBriefingService, type DailyBriefingDto } from "./today-briefing.service.js";
import {
  pickCurrentOrgTarget,
  sortCalendarEventsForAgenda,
  sortPersonalTargets,
  periodoDaMeta,
} from "./today-overview-targets.js";
import { TodayPreferencesService, type MyDayPreferences } from "./today-preferences.service.js";
import {
  TodayService,
  type TodayMetricsDto,
  type TodayRecommendationDto,
} from "./today.service.js";
import { somaNaMoedaBase, totaisPorMoeda, valorNaMoedaBase } from "../shared/moeda.js";

const DAY_MS = 86_400_000;

/**
 * **Os blocos do Meu Dia, para efeito de resiliência** — Fase 1 do doc 19, entregável 5
 * (achado A06 do §3).
 *
 * O 500 corrigido no primeiro commit da Fase 0 (`toDateOnly` recebendo `Date` no cálculo de
 * saúde de conta) apagava aprovações, pipeline, agenda e equipe **de uma vez**: uma única
 * consulta ruim derrubava a resposta inteira, e a tela mais usada do CRM virava um estado
 * vazio.
 *
 * A decisão da Fase 6 do doc 14 — **uma requisição só** (`GET /today/overview`) — continua de
 * pé; o que muda é que a falha deixa de ser da RESPOSTA e passa a ser do BLOCO. Cada fonte
 * roda dentro de um `guard` que captura, registra no log do servidor e devolve um vazio
 * tipado; o bloco que dependia dela recebe a própria mensagem em `blockErrors`, e os outros
 * chegam completos.
 *
 * `preferencias` não é um bloco visível: é a preferência de layout. Quando ela falha, o Meu
 * Dia cai no layout padrão e a tela diz isso no topo, em vez de fingir que o usuário nunca
 * desligou nada.
 */
export type TodayBlockKey =
  | "preferencias"
  | "pendencias"
  | "contas_sem_dono"
  | "painel_comercial"
  | "briefing"
  | "foco"
  | "metas_pessoais"
  | "agenda"
  | "equipe";

/** Resultado de `readAccountsAtRisk` — nomeado para o vazio do `guard` ter tipo. */
interface AccountsAtRiskResult {
  rows: TodayOverviewDto["focus"]["accountsAtRisk"];
  incomplete: boolean;
}

/**
 * Painel comercial vazio: o que a tela mostra quando `TodayService.getMetrics` falha. Zerado
 * de propósito e **sem sparkline** — meia série é pior que série nenhuma, porque o desenho
 * afirma uma tendência que ninguém apurou.
 */
const EMPTY_METRICS: TodayMetricsDto = {
  pipelineOwned: {
    value: 0,
    trend: "neutro",
    sparkline: [],
    currency: "BRL",
    valueByCurrency: {},
    funnel: [],
  },
  avgResponseTimeHours: { value: 0, trend: "neutro", sparkline: [] },
  aiRecommendationApprovalRate: { value: 0, trend: "neutro", sparkline: [] },
  stakeholderCoverage: { coveredCount: 0, totalCount: 0 },
  generatedAt: new Date(0).toISOString(),
};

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
      aguardandoDe: string | null;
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
    /**
     * F5 (mensageria interna Comercial↔PreSales): threads onde a última mensagem foi do
     * PreSales e ninguém do lado Comercial respondeu ainda (`opportunity_message_threads.
     * awaiting_comercial_response`). Mesma granularidade de `waitingCommunications`.
     */
    pendingOpportunityMessages: Array<{
      id: string;
      opportunityId: string;
      opportunityName: string;
      lastMessageAt: string | null;
      lastMessagePreview: string | null;
    }>;
    /** LOTE25: proposta vigente cujo CBS/IBS do CMPCP não fecha; só do que o leitor vê. */
    cmpcpDivergences: Array<{
      id: string;
      opportunityId: string;
      opportunityName: string;
      version: number;
      text: string;
    }>;
    ambiguousLeads: Array<{ id: string; contactName: string | null; matches: number }>;
    /**
     * Obra 1 (dono da conta, 16/11/2026): 8º contador da Central de pendências. **Ausente** =
     * quem lê não tem `companies.owner.queue`: a tela mostra 7 contadores. Ocultar o bloco é
     * preferência de layout e NÃO tira a chave (a tela esconde o contador por `hiddenBlocks`).
     * `total` conta TODAS as contas sem dono (`owner_user_id is null and archived_at is null`);
     * `itens` são as 5 mais recentes. `podeAtribuir` = `business.write` (a rota de atribuição o
     * exige): `false` = modo leitura (vê a fila, não age).
     */
    contasSemDono?: {
      total: number;
      itens: Array<{ id: string; name: string; createdAt: string; origin: string | null }>;
      podeAtribuir: boolean;
    };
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
      hasNextAction: boolean;
    }>;
    accountsAtRisk: Array<{
      companyId: string;
      name: string;
      score: number;
      severity: AccountHealthSeverity;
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
    ownerName: string;
    periodStart: string;
    periodEnd: string;
  }>;
  agenda: {
    meetings: Array<{ id: string; title: string; scheduledAt: string; status: string }>;
    calendarEvents: Array<{
      id: string;
      title: string;
      startsAt: string;
      endsAt: string | null;
      allDay: boolean;
    }>;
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
  /**
   * Blocos que falharam nesta leitura, com a mensagem que a tela mostra DENTRO do bloco.
   * Ausente da chave = bloco carregou. Ver `TodayBlockKey`.
   */
  blockErrors: Partial<Record<TodayBlockKey, string>>;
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
  private readonly logger = new Logger(TodayOverviewService.name);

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
    @Inject(OpportunityMessagingService)
    private readonly opportunityMessaging: OpportunityMessagingService,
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
     * ⚠ `executivo-comercial` NÃO entra: no CMCRM ele é o vendedor (só a PRÓPRIA carteira desde o CRM-B,
     * dono 06/12/2026), não quem gerencia gente.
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

    /**
     * **Resiliência por bloco** (Fase 1 do doc 19, entregável 5).
     *
     * Cada fonte roda aqui dentro. Rejeição vira: log real no servidor (com a causa inteira,
     * que é o que o operador precisa) + vazio tipado para quem consome + uma linha em
     * `blockErrors` para o bloco afetado (com o NOME do que faltou, nunca a mensagem interna
     * do erro — a tela não é lugar de vazar stack ou SQL).
     *
     * Uma fonte pode alimentar mais de um bloco: `listMyDay` é ao mesmo tempo as tarefas
     * vencidas da central de pendências e a lista de tarefas da agenda. Por isso `blocks` é
     * uma lista, e não uma chave só.
     */
    const failures = new Map<TodayBlockKey, Set<string>>();
    const guard = async <T>(
      blocks: TodayBlockKey[],
      part: string,
      run: () => Promise<T>,
      fallback: T,
    ): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        this.logger.error(
          `Meu Dia: falha ao carregar "${part}" (blocos: ${blocks.join(", ")})`,
          error instanceof Error ? error.stack : String(error),
        );
        for (const block of blocks) {
          const parts = failures.get(block) ?? new Set<string>();
          parts.add(part);
          failures.set(block, parts);
        }
        return fallback;
      }
    };

    // A fila de aprovações alimenta indicadores, recomendações e pendências: montada uma vez.
    const approvalsList = this.approvals.list(tenantContext, viewerEmail);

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
      pendingOpportunityMessages,
      leads,
      forecast,
    ] = await Promise.all([
      guard(
        ["preferencias"],
        "suas preferências de layout",
        () =>
          viewer.id
            ? this.preferences.get(tenantContext, viewer.id)
            : Promise.resolve({ hiddenBlocks: [] }),
        { hiddenBlocks: [] } as MyDayPreferences,
      ),
      guard(
        ["briefing"],
        "o briefing do dia",
        () =>
          viewer.id
            ? this.briefing.get(tenantContext, viewer.id)
            : Promise.resolve({
                lines: [],
                status: "sem_briefing" as const,
                generatedAt: null,
                runId: null,
                errorMessage: null,
              }),
        {
          lines: [],
          status: "sem_briefing" as const,
          generatedAt: null,
          runId: null,
          errorMessage: null,
        } as DailyBriefingDto,
      ),
      guard(
        ["painel_comercial"],
        "os indicadores comerciais",
        () => this.today.getMetrics(tenantContext, viewerEmail, approvalsList),
        EMPTY_METRICS,
      ),
      guard(
        ["pendencias"],
        "as recomendações de IA",
        () => this.today.getRecommendations(tenantContext, viewerEmail, approvalsList),
        [] as TodayRecommendationDto[],
      ),
      guard(
        ["pendencias"],
        "as aprovações",
        () => approvalsList,
        [] as Awaited<ReturnType<ApprovalsService["list"]>>,
      ),
      guard(
        ["pendencias", "agenda"],
        "as tarefas do seu dia",
        () => this.tasks.listMyDay(tenantContext, viewerEmail),
        { overdue: [], dueToday: [], generatedAt: new Date(0).toISOString() } as Awaited<
          ReturnType<TasksService["listMyDay"]>
        >,
      ),
      guard(
        ["agenda"],
        "as reuniões de hoje",
        () => this.meetings.listToday(tenantContext, viewerEmail),
        [] as Awaited<ReturnType<MeetingsService["listToday"]>>,
      ),
      guard(
        ["agenda"],
        "a agenda sincronizada",
        () =>
          this.calendar.list(tenantContext, viewerEmail, {
            from: new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString(),
            to: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString(),
          }),
        [] as Awaited<ReturnType<CalendarEventsService["list"]>>,
      ),
      guard(
        ["pendencias"],
        "as conversas aguardando resposta",
        () => this.communications.list(tenantContext, viewerEmail, { status: "aguardando_humano" }),
        [] as Awaited<ReturnType<CommunicationsService["list"]>>,
      ),
      guard(
        ["pendencias"],
        "as mensagens do CMPCP aguardando resposta",
        () => this.opportunityMessaging.listPendingForToday(tenantContext, viewerEmail),
        [] as Awaited<ReturnType<OpportunityMessagingService["listPendingForToday"]>>,
      ),
      guard(
        ["pendencias"],
        "os leads em revisão",
        () => this.leads.list(tenantContext, viewerEmail),
        [] as Awaited<ReturnType<LeadsService["list"]>>,
      ),
      // `AnalyticsService.forecast` recusa quem não tem `reports.view` — e isso NÃO é falha:
      // é o recorte de permissão funcionando. Continua sendo `.catch(() => [])` silencioso,
      // sem marcar bloco nenhum como quebrado, senão todo vendedor veria um erro que não é
      // erro. Só o que escapa desse caminho previsto entra em `blockErrors`.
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
          // Pedido da própria pessoa: não conta como pendência, só diz com quem está.
          aguardandoDe: approval.viewerIsRequester
            ? (approval.deciderLabel ?? "outra pessoa com alçada")
            : null,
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
    const openOpportunities = await guard(
      ["foco", "pendencias"],
      "as oportunidades abertas",
      () =>
        withTenant(this.db, tenantContext, async (trx) => {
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
            .where("status", "=", "aberta")
            // D-EXCLUIR-OPORTUNIDADE (dono, 08/11/2026): excluída (lógica) some do painel de hoje.
            .where("deleted_at", "is", null);
          const scope = await resolveOpportunityScopeCondition(
            trx,
            await resolveOpportunityViewer(trx, viewerEmail),
          );
          if (scope) builder = builder.where(scope);
          return builder.limit(500).execute();
        }),
      [],
    );

    const hoje = diaDaOrganizacao(
      await withTenant(this.db, tenantContext, (trx) =>
        fusoDaOrganizacao(trx, tenantContext.organizationId),
      ),
      now,
    );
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
          hoje,
        );
        return { opportunity, verdict };
      })
      .sort(
        (a, b) =>
          b.verdict.score - a.verdict.score ||
          Number(b.opportunity.value ?? 0) - Number(a.opportunity.value ?? 0),
      );

    const overdueClosings = openOpportunities
      .map((o) => ({
        id: o.id,
        name: o.name,
        value: Number(o.value ?? 0),
        expectedCloseDate: o.expectedCloseDate ? toDateOnly(o.expectedCloseDate) : null,
        daysOverdue: diasDeAtrasoDoFechamento(o.expectedCloseDate, hoje),
      }))
      .filter((o) => o.daysOverdue > 0)
      .sort((a, b) => b.daysOverdue - a.daysOverdue)
      .slice(0, 10);

    const accountsAtRisk = await guard(
      ["foco"],
      "as contas em risco",
      () => this.readAccountsAtRisk(tenantContext, viewerEmail),
      { rows: [], incomplete: true },
    );

    const cmpcpDivergences = await guard(
      ["pendencias"],
      "os valores a conferir do CMPCP",
      () => this.readCmpcpDivergences(tenantContext, viewerEmail),
      [],
    );

    // ── Distribuição por origem (pizza) ────────────────────────────────────────────────────
    const originRows = await guard(
      ["painel_comercial"],
      "a distribuição por origem",
      () =>
        withTenant(this.db, tenantContext, async (trx) => {
          let builder = trx
            .selectFrom("opportunities")
            .select((eb) => ["origin", eb.fn.countAll<string>().as("total")])
            .where("status", "=", "aberta")
            .where("deleted_at", "is", null);
          const scope = await resolveOpportunityScopeCondition(
            trx,
            await resolveOpportunityViewer(trx, viewerEmail),
          );
          if (scope) builder = builder.where(scope);
          return builder.groupBy("origin").execute();
        }),
      [],
    );

    const fuso = await withTenant(this.db, tenantContext, (trx) =>
      fusoDaOrganizacao(trx, tenantContext.organizationId),
    );

    const personalTargets = sortPersonalTargets(
      forecast.filter((target) => target.source === "pessoal"),
      now,
      fuso,
    ).map((target) => ({
      id: target.id,
      label: target.label ?? target.metricLabel,
      metricLabel: target.metricLabel,
      unit: target.unit,
      targetValue: Number(target.targetValue ?? 0),
      actualValue: Number(target.actualValue ?? 0),
      attainmentRatio: Number(target.attainmentRatio ?? 0),
      status: target.status,
      ownerName: target.targetName,
      ...periodoDaMeta(target),
    }));

    // ── Contas sem dono (Obra 1): só para quem atende a fila ────────────────────────────────
    // `org_admin` passa sempre (papel estrutural, sem perfil) — mesma regra de `hasCapability`.
    // Não olha `preferences.hiddenBlocks`: ocultar é escolha de LAYOUT, da tela. A presença da
    // chave diz "este usuário atende a fila" (é o que mostra a caixa em "Personalizar blocos"
    // mesmo com o bloco oculto); sem ela a tela mostra 7 contadores.
    const canQueueOwnerless =
      viewer.role === "org_admin" || viewer.capabilities.includes("companies.owner.queue");
    const contasSemDono = canQueueOwnerless
      ? await guard(
          ["contas_sem_dono"],
          "as contas sem responsável",
          () => this.readOwnerlessCompanies(tenantContext),
          null as Awaited<ReturnType<TodayOverviewService["readOwnerlessCompanies"]>> | null,
        )
      : null;

    // Meta de organização VIGENTE, não a primeira do array — ver `today-overview-targets.ts`
    // (achado medido: mês/trimestre/ano/trimestres passados convivem no mesmo forecast).
    const orgTarget = pickCurrentOrgTarget(forecast, now, fuso);

    const team =
      isManager && canSeeTeamData
        ? await guard(
            ["equipe"],
            "o bloco de equipe",
            () => this.buildTeamBlock(tenantContext, viewer.id),
            { ranking: [], interventions: [] },
          )
        : null;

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
        pendingOpportunityMessages: pendingOpportunityMessages.slice(0, 10).map((thread) => ({
          id: thread.id,
          opportunityId: thread.opportunityId,
          opportunityName: thread.opportunityName,
          lastMessageAt: thread.lastMessageAt,
          lastMessagePreview: thread.lastMessagePreview,
        })),
        cmpcpDivergences,
        ambiguousLeads: leads
          .filter((lead) => ambiguousCount(lead) > 0)
          .slice(0, 10)
          .map((lead) => ({
            id: lead.id,
            contactName: lead.contactName ?? null,
            matches: ambiguousCount(lead),
          })),
        ...(contasSemDono
          ? {
              contasSemDono: {
                ...contasSemDono,
                podeAtribuir:
                  viewer.role === "org_admin" || viewer.capabilities.includes("business.write"),
              },
            }
          : {}),
      },
      commercial: {
        ...metrics,
        originDistribution: originRows.map((row) => ({
          key: row.origin ?? "sem_origem",
          // CMCRM-014: `origin` é lista fechada desde a migration 0103 — rótulo pt-BR por
          // slug, não mais o valor bruto da coluna (que era texto livre e podia duplicar o
          // mesmo rótulo com grafia diferente, ex. "Indicacao"/"Indicação").
          label: opportunityOriginLabel(row.origin) ?? "Sem origem",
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
          hasNextAction: Boolean(opportunity.nextAction?.trim()),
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
        // Dia inteiro antes dos com hora — ver `sortCalendarEventsForAgenda`.
        calendarEvents: sortCalendarEventsForAgenda(calendarEvents)
          .slice(0, 10)
          .map((event) => ({
            id: event.id,
            title: event.title,
            startsAt: new Date(event.startsAt).toISOString(),
            endsAt: event.endsAt ? new Date(event.endsAt).toISOString() : null,
            allDay: event.allDay,
          })),
        tasks: allMyDayTasks.slice(0, 15).map((task) => ({
          id: task.id,
          title: task.title,
          dueAt: task.dueAt ? new Date(task.dueAt).toISOString() : null,
          status: task.status,
          priority: task.priority,
        })),
      },
      team,
      blockErrors: Object.fromEntries(
        Array.from(failures, ([block, parts]) => [
          block,
          `Não foi possível carregar ${Array.from(parts).join(", ")}. O resto da tela continua atualizado.`,
        ]),
      ) as Partial<Record<TodayBlockKey, string>>,
      generatedAt: now.toISOString(),
    };
  }

  private async readCmpcpDivergences(tenantContext: TenantContext, viewerEmail: string) {
    return withTenant(this.db, tenantContext, async (trx) => {
      let consulta = trx
        .selectFrom("proposals as p")
        .innerJoin("presales_proposal_provenance as pr", "pr.proposal_id", "p.id")
        .innerJoin("opportunities", "opportunities.id", "p.opportunity_id")
        .select([
          "p.id",
          "p.opportunity_id as opportunityId",
          "opportunities.name as opportunityName",
          "pr.presales_version as version",
          "p.ibs_cbs",
          "p.cbs_value",
          "p.ibs_value",
        ])
        // LOTE27: só as que não fecham, no banco; um corte antes do filtro sumia com a antiga.
        .where(cbsIbsNaoFechaNoBanco())
        .where("p.presales_discarded_at", "is", null)
        .where("p.archived_at", "is", null)
        .where("opportunities.deleted_at", "is", null)
        // Só a versão vigente: a nova, correta, tira a pendência da anterior.
        .where(
          sql<boolean>`not exists (select 1 from presales_proposal_provenance n
            join proposals np on np.id = n.proposal_id
            where n.demand_id = pr.demand_id
              and coalesce(n.chain_id, n.presales_proposal_id)
                = coalesce(pr.chain_id, pr.presales_proposal_id)
              and n.presales_version > pr.presales_version
              and np.presales_discarded_at is null)`,
        );
      const recorte = await resolveOpportunityScopeCondition(
        trx,
        await resolveOpportunityViewer(trx, viewerEmail),
      );
      if (recorte) consulta = consulta.where(recorte);
      const propostas = await consulta.orderBy("p.created_at", "desc").execute();
      if (!propostas.length) return [];
      const linhas = await trx
        .selectFrom("proposal_items")
        .select(["proposal_id", "ibs_cbs"])
        .where(
          "proposal_id",
          "in",
          propostas.map((p) => p.id),
        )
        .execute();
      const numero = (v: string | null) => (v === null ? undefined : Number(v));
      return propostas.flatMap((p) => {
        const achados = divergenciasDeCbsIbs(
          p.ibs_cbs as unknown as CbsIbs,
          linhas
            .filter((l) => l.proposal_id === p.id)
            .map((l) => (l.ibs_cbs as unknown as CbsIbs | null) ?? undefined),
          { cbs: numero(p.cbs_value), ibs: numero(p.ibs_value) },
        );
        if (!achados.length) return [];
        return [
          {
            id: p.id,
            opportunityId: p.opportunityId,
            opportunityName: p.opportunityName,
            version: p.version,
            text: `Proposta v${p.version} do CMPCP: ${achados.join(" ")} Os valores ficaram como vieram; confira no CMPCP.`,
          },
        ];
      });
    });
  }

  /**
   * Contas sem dono, para o 8º contador da Central de pendências (Obra 1, 16/11/2026): o total e
   * as 5 mais recentes. A consulta é a que o índice parcial `companies_sem_dono_idx`
   * (migration 0120) foi desenhado para servir — `owner_user_id is null and archived_at is null`,
   * `order by created_at desc limit 5` —, por isso o filtro de organização é explícito (a RLS
   * sozinha já isola, mas o predicado explícito é o que casa com a primeira coluna do índice).
   */
  private async readOwnerlessCompanies(tenantContext: TenantContext): Promise<{
    total: number;
    itens: Array<{ id: string; name: string; createdAt: string; origin: string | null }>;
  }> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const base = () =>
        trx
          .selectFrom("companies")
          .where("organization_id", "=", tenantContext.organizationId)
          .where("owner_user_id", "is", null)
          .where("archived_at", "is", null);
      // Em sequência: as duas consultas dividem a mesma transação (uma conexão só).
      const rows = await base()
        .select(["id", "name", "created_at", "origin"])
        .orderBy("created_at", "desc")
        .limit(5)
        .execute();
      const count = await base()
        .select((eb) => eb.fn.countAll<string>().as("total"))
        .executeTakeFirst();
      return {
        total: Number(count?.total ?? 0),
        itens: rows.map((row) => ({
          id: row.id,
          name: row.name,
          createdAt: new Date(row.created_at).toISOString(),
          origin: row.origin ?? null,
        })),
      };
    });
  }

  /**
   * Contas cujo health score CAIU (§2 escopo 2, bloco "foco e contas em risco").
   *
   * ⚠ O score não está gravado: `account_health_snapshots` guarda contadores brutos e o
   * veredito sai de `assessAccountHealth()` na leitura — os dois dias comparados passam pela
   * MESMA regra, sempre. Enquanto houver menos de dois dias de varredura, `incomplete` é
   * `true` e a tela diz que a série ainda não tem passado, em vez de inventar tendência.
   */
  private async readAccountsAtRisk(
    tenantContext: TenantContext,
    viewerEmail: string,
  ): Promise<AccountsAtRiskResult> {
    return withTenant(this.db, tenantContext, async (trx) => {
      // O MESMO recorte da lista de Empresas, na consulta: o corte de 5 é sobre o que a pessoa vê.
      const ownerScope = await resolveOwnerRowCondition(trx, viewerEmail, "companies");
      const days = await trx
        .selectFrom("account_health_snapshots")
        .select("captured_on as capturedOn")
        .distinct()
        .orderBy("captured_on", "desc")
        .limit(2)
        .execute();
      if (days.length === 0) return { rows: [], incomplete: true };

      const latestDay = toDateOnly(days[0]!.capturedOn);
      const previousDay = days[1] ? toDateOnly(days[1]!.capturedOn) : null;

      let snapshots = trx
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
        // D-ARQUIVAR (decisão do dono, 09/11/2026) — empresa arquivada some de Meu Dia.
        .where("companies.archived_at", "is", null);
      if (ownerScope) snapshots = snapshots.where(ownerScope);
      const rows = await snapshots.execute();

      const byCompany = new Map<string, { name: string; latest?: unknown; previous?: unknown }>();
      for (const row of rows) {
        const entry = byCompany.get(row.companyId) ?? { name: row.name };
        const day = toDateOnly(row.capturedOn);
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
          severity: latest.severity,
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
  private async buildTeamBlock(
    tenantContext: TenantContext,
    viewerUserId: string | null,
  ): Promise<NonNullable<TodayOverviewDto["team"]>> {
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
        .leftJoin(
          closingDates(trx).as("fechamento"),
          "fechamento.opportunity_id",
          "opportunities.id",
        )
        .select([
          "fechamento.closed_at as closedAt",
          "owner_user_id as ownerUserId",
          "status",
          "value",
          "currency",
          "next_action as nextAction",
          "updated_at as updatedAt",
        ])
        .where("owner_user_id", "in", memberIds)
        .where("deleted_at", "is", null)
        .where("kind", "=", "standard")
        .execute();

      const ranking = members
        .map((member) => {
          const mine = opportunities.filter((row) => row.ownerUserId === member.id);
          const open = mine.filter((row) => row.status === "aberta");
          return {
            userId: member.id,
            name: member.name,
            openValue: somaNaMoedaBase(open),
            openValueByCurrency: totaisPorMoeda(open),
            openCount: open.length,
            wonValue12m: mine
              .filter(
                (row) =>
                  row.status === "ganha" &&
                  row.closedAt !== null &&
                  new Date(row.closedAt).getTime() >= Date.now() - 365 * DAY_MS,
              )
              .reduce((sum, row) => sum + valorNaMoedaBase(row), 0),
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
