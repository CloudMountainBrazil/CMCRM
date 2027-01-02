import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely, type RawBuilder, type Transaction } from "kysely";
import type { AccountHealthMetrics, Database, TenantContext } from "db";
import {
  closingDates,
  situacaoDoPrazo,
  diaDaOrganizacao,
  diasDeAtrasoDoFechamento,
  withTenant,
  passagemNaoRepetida,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  assessOpportunityRisk,
  QUALITY_ISSUE_CATALOG,
  type RiskSeverity,
} from "../analytics/risk-assessment.js";
import { isIrregularRegistration } from "../enrichment/enrichment-fields.js";
import { assessAccountHealth, type AccountHealthVerdict } from "./account-health.js";
import { somaNaMoedaBase, valorNaMoedaBase } from "../shared/moeda.js";
import {
  resolveOpportunityScopeCondition,
  resolveOpportunityViewer,
} from "../permissions/opportunity-scope.js";
import { resolveWholeAccountCondition } from "../permissions/account-visibility.js";
import { resolveCompanyReadCondition } from "../permissions/row-scope.js";
import { resolveTaskRowCondition } from "../permissions/task-scope.js";
import { resolveCommunicationRowCondition } from "../communications/communication-scope.js";
import { resolveMeetingRowCondition } from "../meetings/meeting-scope.js";
import { resolveDocumentRowCondition } from "../documents/document-scope.js";
import { resolveOwnerRowCondition } from "../permissions/row-scope.js";

/**
 * Mesmo algoritmo (limiares e abreviação) de `formatCurrencyBRL` em
 * `apps/web/src/shared/currency.ts` — duplicado aqui porque API e web não compartilham pacote
 * de formatação, e esta é a mesma função que 6 das 9 telas de moeda já usam (CMCRM-034). Só
 * formata a métrica "pipeline_aberto" (moeda); "contatos"/"ganhas_12m"/"silencio" são
 * contagem/dias, continuam número cru de propósito.
 */
function formatCurrencyBRLParaFatos(value: number): string {
  // 999.999 arredonda para "1.000 mil": a partir daí já é milhão.
  if (value >= 999_950) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}M`;
  }
  if (value >= 10_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  }
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * TODA a matéria-prima **determinística** da aba Inteligência (doc 14 §2 Fase 6, escopo 1).
 *
 * O §1 princípio 4 ("determinístico antes de LLM") e o prompt da fase são explícitos: health
 * score, riscos e digest são calculados no BANCO, sem LLM. Este serviço é onde isso acontece —
 * e é também o que a geração de IA recebe pronto, para o modelo interpretar em vez de contar
 * (contar é o que ele faz pior, e cobra caro para fazer).
 *
 * ⚠ **Reuso, não recriação** (§2 ajuste 2 vindo da Fase 5): risco por oportunidade continua
 * sendo `assessOpportunityRisk()` e a natureza de cada problema de dado continua vindo de
 * `QUALITY_ISSUE_CATALOG`. O que nasce aqui é só o que não existia: agregação POR CONTA.
 *
 * ⚠ **Leitura direta das tabelas de outros módulos**, mesmo padrão já adotado por
 * `AnalyticsService` (que consulta oportunidades, pessoas, empresas e tarefas direto). A regra
 * de "dono da tabela" do doc 10 §2 governa ESCRITA e regra de negócio; agregação de leitura
 * multi-tabela por definição atravessa donos, e fazê-la por chamadas a cinco services
 * devolveria listas inteiras para contar no processo da API — exatamente o custo que o §2 pede
 * para evitar ao criar o endpoint agregador.
 */

/** Recorte de quem está olhando. `null` = sem recorte (perfil vê tudo, ou fatos para a geração). */
interface FactsScope {
  opportunities: RawBuilder<boolean> | null;
  tasks: RawBuilder<boolean> | null;
  communications: RawBuilder<boolean> | null;
  meetings: RawBuilder<boolean> | null;
  documents: RawBuilder<boolean> | null;
  /** Contas que entram em comparações: as que a pessoa lê E cujos negócios vê todos. */
  peerAccounts: RawBuilder<boolean> | null;
  people: RawBuilder<boolean> | null;
}

const NO_SCOPE: FactsScope = {
  opportunities: null,
  tasks: null,
  communications: null,
  meetings: null,
  documents: null,
  peerAccounts: null,
  people: null,
};

const SILENT_DAYS = 14;
const STALE_STAGE_DAYS = 21;
const DAY_MS = 86_400_000;

export interface AccountRisk {
  key: string;
  label: string;
  detail: string;
  severity: RiskSeverity;
  entity: "company" | "opportunity" | "person";
  entityId: string | null;
  entityLabel: string | null;
}

export interface AccountDigestEntry {
  kind:
    | "comunicacao"
    | "mudanca_etapa"
    | "oportunidade_criada"
    | "oportunidade_fechada"
    | "contato_novo"
    | "reuniao"
    | "tarefa_concluida"
    | "documento";
  label: string;
  occurredAt: string;
  entityId: string | null;
}

export interface AccountDigest {
  /** `null` = primeira visita registrada desta conta por este usuário — a tela DIZ isso. */
  since: string | null;
  isFirstVisit: boolean;
  entries: AccountDigestEntry[];
}

export interface WhitespaceProduct {
  id: string;
  name: string;
  category: string | null;
  /** Em quantas OUTRAS contas este produto já foi vendido — é o que ordena a sugestão. */
  adoptedByAccounts: number;
}

export interface AccountWhitespace {
  available: boolean;
  /** Preenchido quando `available = false`: por que o catálogo não pôde ser lido. */
  unavailableReason: string | null;
  purchased: Array<{ id: string; name: string }>;
  offered: Array<{ id: string; name: string }>;
  whitespace: WhitespaceProduct[];
}

export interface AccountBenchmark {
  /** `null` = não há contas comparáveis suficientes; a tela recusa comparar. */
  peerCount: number;
  criteria: string;
  metrics: Array<{
    key: string;
    label: string;
    /**
     * CMCRM-034 resto (QA F4, 10/11/2026): a métrica "pipeline_aberto" sai já formatada em
     * pt-BR ("R$ 20 mil") — mesmo valor que vai pro texto da IA (buildFactsPrompt) e pra tela
     * Inteligência da conta, os dois só interpolam este campo sem reformatar.
     */
    accountValue: number | string | null;
    peerMedian: number | string | null;
    direction: "maior_melhor" | "menor_melhor";
  }>;
}

export interface AccountFacts {
  health: AccountHealthVerdict & { metrics: AccountHealthMetrics };
  risks: AccountRisk[];
  digest: AccountDigest;
  whitespace: AccountWhitespace;
  benchmark: AccountBenchmark;
  /** Instante do evento mais recente conhecido da conta — base da invalidação do cache por evento. */
  watermarkAt: string | null;
}

interface CompanyRow {
  timezone: string | null;
  id: string;
  name: string;
  sector: string | null;
  companySize: string | null;
  businessSize: string | null;
  registrationStatus: string | null;
  ownerUserId: string | null;
  lastInteractionAt: Date | null;
  annualRevenue: string | null;
}

/** Rótulo do item de digest de comunicação — fora do template para não aninhar interpolações. */
function describeMessage(channel: string, preview: string | null): string {
  const base = `Nova mensagem (${channel})`;
  return preview ? `${base}: ${preview.slice(0, 120)}` : base;
}

@Injectable()
export class AccountFactsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async collect(
    tenantContext: TenantContext,
    companyId: string,
    viewerUserId: string | null,
    now = new Date(),
    /** Informado = números, riscos e novidades saem recortados pelo alcance desta pessoa. */
    viewerEmail?: string,
  ): Promise<AccountFacts> {
    return withTenant(this.db, tenantContext, async (trx) => {
      const scope = viewerEmail ? await this.resolveScope(trx, viewerEmail) : NO_SCOPE;
      const company = await this.loadCompany(trx, companyId);
      const metrics = await this.collectMetrics(trx, company, now, scope);
      const health = assessAccountHealth(metrics);
      const [risks, watermarkAt] = await Promise.all([
        this.collectRisks(trx, company, metrics, now, scope),
        this.readWatermark(trx, companyId),
      ]);
      const [digest, whitespace, benchmark] = await Promise.all([
        this.buildDigest(trx, companyId, viewerUserId, scope),
        this.buildWhitespace(trx, companyId, scope),
        this.buildBenchmark(trx, company, metrics, now, scope),
      ]);
      return { health: { ...health, metrics }, risks, digest, whitespace, benchmark, watermarkAt };
    });
  }

  private async resolveScope(trx: Transaction<Database>, viewerEmail: string): Promise<FactsScope> {
    const viewer = await resolveOpportunityViewer(trx, viewerEmail);
    return {
      opportunities: (await resolveOpportunityScopeCondition(trx, viewer)) ?? null,
      tasks: await resolveTaskRowCondition(trx, viewerEmail),
      communications: await resolveCommunicationRowCondition(trx, viewer),
      meetings: await resolveMeetingRowCondition(trx, viewer),
      documents: await resolveDocumentRowCondition(trx, viewer),
      peerAccounts: await this.resolvePeerAccounts(trx, viewerEmail),
      people: await resolveOwnerRowCondition(trx, viewerEmail, "people"),
    };
  }

  /**
   * Numerador e divisor das comparações saem do mesmo conjunto de contas: somar só os negócios
   * visíveis e dividir por todas as contas leva a mediana a zero. `null` = sem recorte.
   * A condição se refere a `companies`, que precisa estar na consulta.
   */
  private async resolvePeerAccounts(
    trx: Transaction<Database>,
    viewerEmail: string,
  ): Promise<RawBuilder<boolean> | null> {
    const conditions = [
      await resolveCompanyReadCondition(trx, viewerEmail),
      await resolveWholeAccountCondition(trx, viewerEmail, sql`companies.id`),
    ].filter((condition) => condition !== null);
    if (conditions.length === 0) return null;
    const juntas = sql.join(conditions, sql` and `);
    return sql<boolean>`(${juntas})`;
  }

  /** Só as métricas — usado pela varredura diária que grava `account_health_snapshots`. */
  async collectMetricsForCompany(
    trx: Transaction<Database>,
    companyId: string,
    now: Date,
  ): Promise<AccountHealthMetrics> {
    const company = await this.loadCompany(trx, companyId);
    return this.collectMetrics(trx, company, now);
  }

  private async loadCompany(trx: Transaction<Database>, companyId: string): Promise<CompanyRow> {
    const row = await trx
      .selectFrom("companies")
      .select((eb) =>
        eb
          .selectFrom("organizations")
          .select("timezone")
          .whereRef("organizations.id", "=", "companies.organization_id")
          .as("timezone"),
      )
      .select([
        "id",
        "name",
        "sector",
        "company_size as companySize",
        "business_size as businessSize",
        "registration_status as registrationStatus",
        "owner_user_id as ownerUserId",
        "last_interaction_at as lastInteractionAt",
        "annual_revenue as annualRevenue",
      ])
      .where("id", "=", companyId)
      .executeTakeFirstOrThrow();
    return row as CompanyRow;
  }

  private async collectMetrics(
    trx: Transaction<Database>,
    company: CompanyRow,
    now: Date,
    scope: FactsScope = NO_SCOPE,
  ): Promise<AccountHealthMetrics> {
    const staleCutoff = new Date(now.getTime() - STALE_STAGE_DAYS * DAY_MS);
    const twelveMonthsAgo = new Date(now.getTime() - 365 * DAY_MS);
    const ninetyDaysAgo = new Date(now.getTime() - 90 * DAY_MS);

    const [opportunities, contacts, hostile, tasks, meetings, lastActivity] = await Promise.all([
      trx
        .selectFrom("opportunities")
        .leftJoin(
          (eb) =>
            eb
              .selectFrom("opportunity_stage_history")
              .select([
                "opportunity_id as opportunityId",
                sql<Date>`max(changed_at)`.as("lastChangedAt"),
              ])
              .groupBy("opportunity_id")
              .as("history"),
          (join) => join.onRef("history.opportunityId", "=", "opportunities.id"),
        )
        .leftJoin(
          closingDates(trx).as("fechamento"),
          "fechamento.opportunity_id",
          "opportunities.id",
        )
        .select([
          "fechamento.closed_at as closedAt",
          "opportunities.id",
          "opportunities.status",
          "opportunities.value",
          "opportunities.next_action as nextAction",
          "opportunities.expected_close_date as expectedCloseDate",
          "opportunities.last_contact_at as lastContactAt",
          "opportunities.owner_user_id as ownerUserId",
          "opportunities.risks",
          "opportunities.name",
          "opportunities.updated_at as updatedAt",
          "history.lastChangedAt as lastStageChangeAt",
        ])
        .where("opportunities.company_id", "=", company.id)
        .where("opportunities.deleted_at", "is", null)
        // CMPEX F7 (A1): aditivo fora de contagem e valor de ganhos.
        .where("opportunities.kind", "=", "standard")
        .$if(scope.opportunities !== null, (qb) => qb.where(scope.opportunities!))
        .execute(),
      trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select([
          "people.id",
          "people.name",
          "people.decision_role as decisionRole",
          "people.stance",
          "people.created_at as createdAt",
        ])
        .where("company_people.company_id", "=", company.id)
        .where("people.status", "=", "ativo")
        .where("people.anonymized_at", "is", null)
        // D-ARQUIVAR (decisão do dono, 09/11/2026) — pessoa arquivada some do painel.
        .where("people.archived_at", "is", null)
        .where("people.anonymized_at", "is", null)
        .execute(),
      trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select(["people.id", "people.name"])
        .where("company_people.company_id", "=", company.id)
        .where("people.status", "=", "ativo")
        .where("people.anonymized_at", "is", null)
        .where("people.stance", "in", ["opositor", "cetico"])
        .where("people.decision_role", "is not", null)
        .where("people.archived_at", "is", null)
        .where("people.anonymized_at", "is", null)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom("tasks")
                .select("tasks.id")
                .whereRef("tasks.person_id", "=", "people.id")
                .where("tasks.status", "=", "aberta")
                .where("tasks.archived_at", "is", null),
            ),
          ),
        )
        .execute(),
      trx
        .selectFrom("tasks")
        .innerJoin("organizations", "organizations.id", "tasks.organization_id")
        .select(["tasks.id", "tasks.status", "tasks.due_at as dueAt", "organizations.timezone"])
        .where("tasks.company_id", "=", company.id)
        // D-ARQUIVAR (decisão do dono, 09/11/2026) — tarefa arquivada some do painel.
        .where("tasks.archived_at", "is", null)
        .$if(scope.tasks !== null, (qb) => qb.where(scope.tasks!))
        .execute(),
      trx
        .selectFrom("meetings")
        .select(["id"])
        .where("company_id", "=", company.id)
        .where("scheduled_at", ">=", ninetyDaysAgo)
        .where("archived_at", "is", null)
        .where("situation", "not in", ["cancelada", "nao_realizada"])
        .$if(scope.meetings !== null, (qb) => qb.where(scope.meetings!))
        .execute(),
      trx
        .selectFrom("activities")
        .select([sql<Date | null>`max(occurred_at)`.as("lastOccurredAt")])
        .where("company_id", "=", company.id)
        .where("archived_at", "is", null)
        .executeTakeFirst(),
    ]);

    const open = opportunities.filter((o) => o.status === "aberta");
    const lastInteraction = [
      company.lastInteractionAt ? new Date(company.lastInteractionAt) : null,
      lastActivity?.lastOccurredAt ? new Date(lastActivity.lastOccurredAt) : null,
    ]
      .filter((d): d is Date => d !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0];

    return {
      openOpportunities: open.length,
      openOpportunitiesValue: somaNaMoedaBase(open),
      openOpportunitiesWithoutNextAction: open.filter((o) => !o.nextAction).length,
      openOpportunitiesOverdueClose: open.filter(
        (o) =>
          diasDeAtrasoDoFechamento(o.expectedCloseDate, diaDaOrganizacao(company.timezone, now)) >
          0,
      ).length,
      openOpportunitiesStale21d: open.filter((o) => {
        const reference = o.lastStageChangeAt ?? o.updatedAt;
        return reference !== null && new Date(reference) < staleCutoff;
      }).length,
      wonOpportunities12m: opportunities.filter(
        (o) =>
          o.status === "ganha" && o.closedAt !== null && new Date(o.closedAt) >= twelveMonthsAgo,
      ).length,
      lostOpportunities12m: opportunities.filter(
        (o) =>
          o.status === "perdida" && o.closedAt !== null && new Date(o.closedAt) >= twelveMonthsAgo,
      ).length,
      contactsTotal: contacts.length,
      contactsWithDecisionRole: contacts.filter((c) => c.decisionRole !== null).length,
      contactsHostileWithoutPlan: hostile.length,
      daysSinceLastInteraction: lastInteraction
        ? Math.floor((now.getTime() - lastInteraction.getTime()) / DAY_MS)
        : null,
      registrationIrregular: isIrregularRegistration(company.registrationStatus),
      hasOwner: company.ownerUserId !== null,
      openTasks: tasks.filter((t) => t.status === "aberta").length,
      overdueTasks: tasks.filter(
        (t) => t.status === "aberta" && situacaoDoPrazo(t.dueAt, t.timezone, now).atrasada,
      ).length,
      meetings90d: meetings.length,
    };
  }

  /**
   * Riscos e alertas da conta. Os cinco que o §2 nomeia estão aqui, e cada um vem da fonte que
   * já é dona daquela regra — nenhuma severidade inventada: as de dado vêm de
   * `QUALITY_ISSUE_CATALOG`, as de oportunidade vêm de `assessOpportunityRisk`.
   */
  private async collectRisks(
    trx: Transaction<Database>,
    company: CompanyRow,
    metrics: AccountHealthMetrics,
    now: Date,
    scope: FactsScope,
  ): Promise<AccountRisk[]> {
    const risks: AccountRisk[] = [];

    if (metrics.registrationIrregular) {
      const meta = QUALITY_ISSUE_CATALOG.empresa_cnpj_irregular;
      risks.push({
        key: meta.kind,
        label: meta.label,
        detail: `${meta.description} Situação atual: ${company.registrationStatus ?? "desconhecida"}.`,
        severity: meta.severity,
        entity: "company",
        entityId: company.id,
        entityLabel: company.name,
      });
    }

    if (metrics.contactsTotal <= 1) {
      risks.push({
        key: "conta_contato_unico",
        label: metrics.contactsTotal === 0 ? "Conta sem contato" : "Conta com um único contato",
        detail:
          metrics.contactsTotal === 0
            ? "Não há nenhuma pessoa ativa vinculada a esta empresa — qualquer avanço depende de prospecção nova."
            : "A relação inteira depende de uma pessoa: uma saída da empresa zera o acesso à conta.",
        severity: metrics.contactsTotal === 0 ? "alto" : "medio",
        entity: "company",
        entityId: company.id,
        entityLabel: company.name,
      });
    }

    if (metrics.contactsHostileWithoutPlan > 0) {
      const hostile = await trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select([
          "people.id",
          "people.name",
          "people.stance",
          "people.decision_role as decisionRole",
        ])
        .where("company_people.company_id", "=", company.id)
        .where("people.status", "=", "ativo")
        .where("people.anonymized_at", "is", null)
        .where("people.stance", "in", ["opositor", "cetico"])
        .where("people.decision_role", "is not", null)
        .where("people.archived_at", "is", null)
        .where("people.anonymized_at", "is", null)
        .$if(scope.people !== null, (qb) => qb.where(scope.people!))
        .execute();
      for (const person of hostile) {
        risks.push({
          key: "decisor_hostil_sem_plano",
          label: `Decisor com postura ${person.stance === "opositor" ? "opositora" : "cética"} sem plano`,
          detail: `${person.name} (${person.decisionRole}) está registrado como ${person.stance} e não há tarefa aberta endereçada a esta pessoa.`,
          severity: "alto",
          entity: "person",
          entityId: person.id,
          entityLabel: person.name,
        });
      }
    }

    const openOpportunities = await trx
      .selectFrom("opportunities")
      .leftJoin(
        (eb) =>
          eb
            .selectFrom("opportunity_stage_history")
            .select([
              "opportunity_id as opportunityId",
              sql<Date>`max(changed_at)`.as("lastChangedAt"),
            ])
            .groupBy("opportunity_id")
            .as("history"),
        (join) => join.onRef("history.opportunityId", "=", "opportunities.id"),
      )
      .select([
        "opportunities.id",
        "opportunities.name",
        "opportunities.risks",
        "opportunities.next_action as nextAction",
        "opportunities.expected_close_date as expectedCloseDate",
        "opportunities.value",
        "opportunities.last_contact_at as lastContactAt",
        "opportunities.owner_user_id as ownerUserId",
        "opportunities.updated_at as updatedAt",
        "history.lastChangedAt as lastStageChangeAt",
      ])
      .where("opportunities.company_id", "=", company.id)
      .where("opportunities.status", "=", "aberta")
      .where("opportunities.deleted_at", "is", null)
      .$if(scope.opportunities !== null, (qb) => qb.where(scope.opportunities!))
      .execute();

    for (const opportunity of openOpportunities) {
      const reference = opportunity.lastStageChangeAt ?? opportunity.updatedAt;
      const daysInStage =
        reference === null
          ? null
          : Math.floor((now.getTime() - new Date(reference).getTime()) / DAY_MS);
      const verdict = assessOpportunityRisk(
        {
          risks: (opportunity.risks as string[] | null) ?? [],
          nextAction: opportunity.nextAction,
          expectedCloseDate: opportunity.expectedCloseDate,
          value: opportunity.value,
          daysInStage,
          lastContactAt: opportunity.lastContactAt,
          ownerUserId: opportunity.ownerUserId,
        },
        now,
        diaDaOrganizacao(company.timezone, now),
      );
      if (verdict.severity === "baixo") continue;
      risks.push({
        key: "oportunidade_em_risco",
        label: `Oportunidade em risco: ${opportunity.name}`,
        detail: verdict.factors.map((f) => f.label).join(" · "),
        severity: verdict.severity,
        entity: "opportunity",
        entityId: opportunity.id,
        entityLabel: opportunity.name,
      });
    }

    if (
      metrics.daysSinceLastInteraction !== null &&
      metrics.daysSinceLastInteraction >= SILENT_DAYS
    ) {
      risks.push({
        key: "silencio_prolongado",
        label: "Silêncio prolongado",
        detail: `Última interação registrada há ${metrics.daysSinceLastInteraction} dias.`,
        severity: metrics.daysSinceLastInteraction >= 30 ? "alto" : "medio",
        entity: "company",
        entityId: company.id,
        entityLabel: company.name,
      });
    }

    const order: Record<RiskSeverity, number> = { critico: 0, alto: 1, medio: 2, baixo: 3 };
    return risks.sort((a, b) => order[a.severity] - order[b.severity]);
  }

  /**
   * "O que mudou desde sua última visita" (§2 escopo 1, grupo Ação e contexto).
   *
   * ⚠ **O marco é por usuário**, não uma janela fixa: `account_visits`. Recarregar a página não
   * pode apagar o digest — por isso a janela de continuidade de 30 minutos usa
   * `previous_viewed_at`. Sem isso, o F5 seguinte responderia "nada mudou" para quem acabou de
   * abrir a conta pela primeira vez em duas semanas.
   */
  private async buildDigest(
    trx: Transaction<Database>,
    companyId: string,
    viewerUserId: string | null,
    scope: FactsScope,
  ): Promise<AccountDigest> {
    if (viewerUserId === null) {
      return { since: null, isFirstVisit: true, entries: [] };
    }
    const visit = await trx
      .selectFrom("account_visits")
      .select(["last_viewed_at as lastViewedAt", "previous_viewed_at as previousViewedAt"])
      .where("user_id", "=", viewerUserId)
      .where("company_id", "=", companyId)
      .executeTakeFirst();

    if (!visit) return { since: null, isFirstVisit: true, entries: [] };

    const lastViewedAt = new Date(visit.lastViewedAt);
    const withinSameSession = Date.now() - lastViewedAt.getTime() < 30 * 60 * 1000;
    const since =
      withinSameSession && visit.previousViewedAt ? new Date(visit.previousViewedAt) : lastViewedAt;
    const sinceIso = since.toISOString();

    const [communications, stageChanges, opportunities, contacts, meetings, tasks, documents] =
      await Promise.all([
        trx
          .selectFrom("communications")
          .select(["id", "channel", "last_message_at as at", "last_message_preview as preview"])
          .where("company_id", "=", companyId)
          .where("last_message_at", ">", since)
          .$if(scope.communications !== null, (qb) => qb.where(scope.communications!))
          .orderBy("last_message_at", "desc")
          .limit(10)
          .execute(),
        trx
          .selectFrom("opportunity_stage_history")
          .innerJoin(
            "opportunities",
            "opportunities.id",
            "opportunity_stage_history.opportunity_id",
          )
          .leftJoin("stages", "stages.id", "opportunity_stage_history.to_stage_id")
          .select([
            "opportunity_stage_history.id",
            "opportunities.id as opportunityId",
            "opportunities.name as opportunityName",
            "stages.name as stageName",
            "opportunity_stage_history.changed_at as at",
          ])
          .where("opportunities.company_id", "=", companyId)
          .where("opportunities.deleted_at", "is", null)
          .where("opportunity_stage_history.changed_at", ">", since)
          .where(passagemNaoRepetida("opportunity_stage_history"))
          .$if(scope.opportunities !== null, (qb) => qb.where(scope.opportunities!))
          .orderBy("opportunity_stage_history.changed_at", "desc")
          .limit(10)
          .execute(),
        trx
          .selectFrom("opportunities")
          .select(["id", "name", "status", "created_at as createdAt", "updated_at as updatedAt"])
          .where("company_id", "=", companyId)
          .where("deleted_at", "is", null)
          .where((eb) => eb.or([eb("created_at", ">", since), eb("updated_at", ">", since)]))
          .$if(scope.opportunities !== null, (qb) => qb.where(scope.opportunities!))
          .orderBy("updated_at", "desc")
          .limit(10)
          .execute(),
        trx
          .selectFrom("company_people")
          .innerJoin("people", "people.id", "company_people.person_id")
          .select(["people.id", "people.name", "company_people.created_at as at"])
          .where("company_people.company_id", "=", companyId)
          .where("company_people.created_at", ">", since)
          .where("people.archived_at", "is", null)
          .where("people.anonymized_at", "is", null)
          .$if(scope.people !== null, (qb) => qb.where(scope.people!))
          .orderBy("company_people.created_at", "desc")
          .limit(10)
          .execute(),
        trx
          .selectFrom("meetings")
          .select(["id", "title", "scheduled_at as at", "status"])
          .where("company_id", "=", companyId)
          .where("updated_at", ">", since)
          .where("archived_at", "is", null)
          .$if(scope.meetings !== null, (qb) => qb.where(scope.meetings!))
          .orderBy("scheduled_at", "desc")
          .limit(10)
          .execute(),
        trx
          .selectFrom("tasks")
          .select(["id", "title", "completed_at as at"])
          .where("company_id", "=", companyId)
          .where("status", "=", "concluida")
          .where("completed_at", ">", since)
          .$if(scope.tasks !== null, (qb) => qb.where(scope.tasks!))
          .where("archived_at", "is", null)
          .orderBy("completed_at", "desc")
          .limit(10)
          .execute(),
        trx
          .selectFrom("documents")
          .select(["id", "file_name as fileName", "created_at as at"])
          .where("company_id", "=", companyId)
          .where("created_at", ">", since)
          .where("archived_at", "is", null)
          .$if(scope.documents !== null, (qb) => qb.where(scope.documents!))
          .orderBy("created_at", "desc")
          .limit(10)
          .execute(),
      ]);

    const entries: AccountDigestEntry[] = [
      ...communications.map((row) => ({
        kind: "comunicacao" as const,
        label: describeMessage(row.channel, row.preview),
        occurredAt: new Date(row.at as unknown as string).toISOString(),
        entityId: row.id,
      })),
      ...stageChanges.map((row) => ({
        kind: "mudanca_etapa" as const,
        label: `${row.opportunityName} avançou para ${row.stageName ?? "outra etapa"}`,
        occurredAt: new Date(row.at as unknown as string).toISOString(),
        entityId: row.opportunityId,
      })),
      ...opportunities.map((row) => {
        const created = new Date(row.createdAt as unknown as string) > since;
        return {
          kind: (created ? "oportunidade_criada" : "oportunidade_fechada") as
            "oportunidade_criada" | "oportunidade_fechada",
          label: created
            ? `Oportunidade criada: ${row.name}`
            : `Oportunidade ${row.name} agora está ${row.status}`,
          occurredAt: new Date(
            (created ? row.createdAt : row.updatedAt) as unknown as string,
          ).toISOString(),
          entityId: row.id,
        };
      }),
      ...contacts.map((row) => ({
        kind: "contato_novo" as const,
        label: `Contato vinculado: ${row.name}`,
        occurredAt: new Date(row.at as unknown as string).toISOString(),
        entityId: row.id,
      })),
      ...meetings.map((row) => ({
        kind: "reuniao" as const,
        label: `Reunião ${row.status}: ${row.title}`,
        occurredAt: new Date(row.at as unknown as string).toISOString(),
        entityId: row.id,
      })),
      ...tasks.map((row) => ({
        kind: "tarefa_concluida" as const,
        label: `Tarefa concluída: ${row.title}`,
        occurredAt: new Date(row.at as unknown as string).toISOString(),
        entityId: row.id,
      })),
      ...documents.map((row) => ({
        kind: "documento" as const,
        label: `Documento anexado: ${row.fileName}`,
        occurredAt: new Date(row.at as unknown as string).toISOString(),
        entityId: row.id,
      })),
    ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

    return { since: sinceIso, isFirstVisit: false, entries: entries.slice(0, 20) };
  }

  /** Registra a visita — chamado DEPOIS de montar o digest, nunca antes (senão o marco vira "agora"). */
  async touchVisit(
    tenantContext: TenantContext,
    companyId: string,
    viewerUserId: string,
    now = new Date(),
  ): Promise<void> {
    await withTenant(this.db, tenantContext, async (trx) => {
      const existing = await trx
        .selectFrom("account_visits")
        .select(["id", "last_viewed_at as lastViewedAt"])
        .where("user_id", "=", viewerUserId)
        .where("company_id", "=", companyId)
        .executeTakeFirst();
      if (!existing) {
        await trx
          .insertInto("account_visits")
          .values({
            organization_id: tenantContext.organizationId,
            user_id: viewerUserId,
            company_id: companyId,
            last_viewed_at: now.toISOString(),
            previous_viewed_at: null,
          })
          .execute();
        return;
      }
      const lastViewedAt = new Date(existing.lastViewedAt);
      const newSession = now.getTime() - lastViewedAt.getTime() >= 30 * 60 * 1000;
      await trx
        .updateTable("account_visits")
        .set({
          last_viewed_at: now.toISOString(),
          ...(newSession ? { previous_viewed_at: lastViewedAt.toISOString() } : {}),
        })
        .where("id", "=", existing.id)
        .execute();
    });
  }

  /**
   * Whitespace de cross-sell (§2 escopo 1, grupo Conversa e comparação).
   *
   * ⚠ **Dependência cruzada resolvida pelo MESMO gate** (o §2 manda resolver): Produtos e
   * Propostas ficam atrás da integração `presales` (`integration_settings.enabled`), e o card
   * respeita isso — sem a integração, ele não inventa catálogo nem some da tela: diz que o
   * catálogo está indisponível e por quê (princípio 5). A alternativa (ler o catálogo mesmo
   * assim) mostraria na Inteligência exatamente o dado que a Administração decidiu esconder.
   *
   * "Já compra" = produto em item de proposta de oportunidade GANHA. "Já foi ofertado" = item
   * de proposta de oportunidade que não foi ganha. O resto do catálogo ativo é whitespace,
   * ordenado por adoção real em OUTRAS contas — a sugestão mais defensável é a que outras
   * contas parecidas já compram.
   */
  private async buildWhitespace(
    trx: Transaction<Database>,
    companyId: string,
    scope: FactsScope,
  ): Promise<AccountWhitespace> {
    const gate = await trx
      .selectFrom("integration_settings")
      .select(["enabled"])
      .where("integration_key", "=", "presales")
      .executeTakeFirst();
    if (!gate?.enabled) {
      return {
        available: false,
        unavailableReason:
          "O catálogo de produtos depende da integração CMPCP, que não está habilitada nesta organização (Administração › Integrações).",
        purchased: [],
        offered: [],
        whitespace: [],
      };
    }

    const items = await trx
      .selectFrom("proposal_items")
      .innerJoin("proposals", "proposals.id", "proposal_items.proposal_id")
      .innerJoin("opportunities", "opportunities.id", "proposals.opportunity_id")
      .innerJoin("companies", "companies.id", "opportunities.company_id")
      .innerJoin("products", "products.id", "proposal_items.product_id")
      .select([
        "products.id",
        "products.name",
        "opportunities.company_id as companyId",
        "opportunities.status",
      ])
      .where("proposal_items.product_id", "is not", null)
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — proposta arquivada some do whitespace/benchmark.
      .where("proposals.archived_at", "is", null)
      // CRM-DISC: rascunho descartado no Pre-Sales não é oferta.
      .where("proposals.presales_discarded_at", "is", null)
      .$if(scope.opportunities !== null, (qb) => qb.where(scope.opportunities!))
      // Nas OUTRAS contas, só as comparáveis para esta pessoa.
      .$if(scope.peerAccounts !== null, (qb) =>
        qb.where((eb) => eb.or([eb("companies.id", "=", companyId), scope.peerAccounts!])),
      )
      .execute();

    const purchased = new Map<string, string>();
    const offered = new Map<string, string>();
    const adoption = new Map<string, Set<string>>();
    for (const item of items) {
      if (item.status === "ganha") {
        if (item.companyId === companyId) purchased.set(item.id, item.name);
        const set = adoption.get(item.id) ?? new Set<string>();
        set.add(item.companyId as string);
        adoption.set(item.id, set);
      } else if (item.companyId === companyId) {
        offered.set(item.id, item.name);
      }
    }

    const catalog = await trx
      .selectFrom("products")
      .select(["id", "name", "category"])
      .where("status", "=", "ativo")
      .execute();

    const whitespace = catalog
      .filter((product) => !purchased.has(product.id) && !offered.has(product.id))
      .map((product) => ({
        id: product.id,
        name: product.name,
        category: product.category,
        adoptedByAccounts: Array.from(adoption.get(product.id) ?? []).filter(
          (id) => id !== companyId,
        ).length,
      }))
      .sort((a, b) => b.adoptedByAccounts - a.adoptedByAccounts || a.name.localeCompare(b.name))
      .slice(0, 12);

    return {
      available: true,
      unavailableReason: null,
      purchased: Array.from(purchased, ([id, name]) => ({ id, name })),
      offered: Array.from(offered, ([id, name]) => ({ id, name })),
      whitespace,
    };
  }

  /**
   * Benchmark contra contas similares (§2 escopo 1). Similar = mesmo setor; quando a conta tem
   * porte declarado, o porte também precisa bater. **Menos de 3 pares = a tela recusa comparar**
   * — mediana de dois vizinhos não é benchmark, é coincidência.
   */
  private async buildBenchmark(
    trx: Transaction<Database>,
    company: CompanyRow,
    metrics: AccountHealthMetrics,
    now: Date,
    scope: FactsScope,
  ): Promise<AccountBenchmark> {
    const criteria = company.businessSize
      ? `setor ${company.sector ?? "não informado"} e porte ${company.businessSize}`
      : `setor ${company.sector ?? "não informado"}`;

    let query = trx
      .selectFrom("companies")
      .select(["id", "last_interaction_at as lastInteractionAt"])
      .where("id", "!=", company.id)
      // D-ARQUIVAR (decisão do dono, 09/11/2026) — empresa arquivada não entra no benchmark.
      .where("archived_at", "is", null)
      .$if(scope.peerAccounts !== null, (qb) => qb.where(scope.peerAccounts!))
      .limit(200);
    query = company.sector
      ? query.where("sector", "=", company.sector)
      : query.where("sector", "is", null);
    if (company.businessSize) query = query.where("business_size", "=", company.businessSize);
    const peers = await query.execute();

    if (peers.length < 3) {
      return { peerCount: peers.length, criteria, metrics: [] };
    }

    const peerIds = peers.map((p) => p.id);
    const [peerOpportunities, peerContacts] = await Promise.all([
      trx
        .selectFrom("opportunities")
        .select(["company_id as companyId", "status", "value", "currency"])
        .where("company_id", "in", peerIds)
        .where("deleted_at", "is", null)
        .$if(scope.opportunities !== null, (qb) => qb.where(scope.opportunities!))
        .execute(),
      trx
        .selectFrom("company_people")
        .innerJoin("people", "people.id", "company_people.person_id")
        .select(["company_people.company_id as companyId"])
        .where("company_people.company_id", "in", peerIds)
        .where("people.status", "=", "ativo")
        .where("people.anonymized_at", "is", null)
        .execute(),
    ]);

    const openValueByCompany = new Map<string, number>();
    const wonByCompany = new Map<string, number>();
    for (const row of peerOpportunities) {
      const id = row.companyId as string;
      if (row.status === "aberta") {
        openValueByCompany.set(id, (openValueByCompany.get(id) ?? 0) + valorNaMoedaBase(row));
      } else if (row.status === "ganha") {
        wonByCompany.set(id, (wonByCompany.get(id) ?? 0) + 1);
      }
    }
    const contactsByCompany = new Map<string, number>();
    for (const row of peerContacts) {
      const id = row.companyId as string;
      contactsByCompany.set(id, (contactsByCompany.get(id) ?? 0) + 1);
    }

    const median = (values: number[]): number | null => {
      if (values.length === 0) return null;
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0
        ? (sorted[middle - 1]! + sorted[middle]!) / 2
        : sorted[middle]!;
    };

    const peerSilence = peers.map((peer) =>
      peer.lastInteractionAt
        ? Math.floor((now.getTime() - new Date(peer.lastInteractionAt).getTime()) / DAY_MS)
        : 0,
    );

    return {
      peerCount: peers.length,
      criteria,
      metrics: [
        {
          key: "pipeline_aberto",
          label: "Pipeline aberto (R$)",
          accountValue: formatCurrencyBRLParaFatos(metrics.openOpportunitiesValue),
          peerMedian: (() => {
            const mediana = median(peerIds.map((id) => openValueByCompany.get(id) ?? 0));
            return mediana === null ? null : formatCurrencyBRLParaFatos(mediana);
          })(),
          direction: "maior_melhor",
        },
        {
          key: "contatos",
          label: "Contatos ativos",
          accountValue: metrics.contactsTotal,
          peerMedian: median(peerIds.map((id) => contactsByCompany.get(id) ?? 0)),
          direction: "maior_melhor",
        },
        {
          key: "ganhas_12m",
          label: "Negócios ganhos (12 meses)",
          accountValue: metrics.wonOpportunities12m,
          peerMedian: median(peerIds.map((id) => wonByCompany.get(id) ?? 0)),
          direction: "maior_melhor",
        },
        {
          key: "silencio",
          label: "Dias sem interação",
          accountValue: metrics.daysSinceLastInteraction,
          peerMedian: median(peerSilence),
          direction: "menor_melhor",
        },
      ],
    };
  }

  /**
   * Relógio de invalidação por evento: o instante do evento mais recente da conta. Se este
   * relógio andou depois da geração do cache, o cache está velho — e a tela sabe dizer por quê,
   * sem nenhuma trigger espalhada pelas tabelas de outros módulos.
   */
  private async readWatermark(
    trx: Transaction<Database>,
    companyId: string,
  ): Promise<string | null> {
    const row = await trx
      .selectFrom("companies")
      .select((eb) => [
        eb
          .selectFrom("communications")
          .select(sql<Date | null>`max(last_message_at)`.as("v"))
          .whereRef("communications.company_id", "=", "companies.id")
          .as("communicationAt"),
        eb
          .selectFrom("opportunities")
          .select(sql<Date | null>`max(updated_at)`.as("v"))
          .whereRef("opportunities.company_id", "=", "companies.id")
          .where("opportunities.deleted_at", "is", null)
          .as("opportunityAt"),
        eb
          .selectFrom("company_people")
          .select(sql<Date | null>`max(created_at)`.as("v"))
          .whereRef("company_people.company_id", "=", "companies.id")
          .as("contactAt"),
        eb
          .selectFrom("meetings")
          .select(sql<Date | null>`max(updated_at)`.as("v"))
          .whereRef("meetings.company_id", "=", "companies.id")
          .where("meetings.situation", "not in", ["cancelada", "nao_realizada"])
          .as("meetingAt"),
        eb
          .selectFrom("documents")
          .select(sql<Date | null>`max(created_at)`.as("v"))
          .whereRef("documents.company_id", "=", "companies.id")
          .as("documentAt"),
        eb
          .selectFrom("activities")
          .select(sql<Date | null>`max(occurred_at)`.as("v"))
          .whereRef("activities.company_id", "=", "companies.id")
          .as("activityAt"),
        "companies.updated_at as companyAt",
      ])
      .where("companies.id", "=", companyId)
      .executeTakeFirst();
    if (!row) return null;
    const candidates = [
      row.communicationAt,
      row.opportunityAt,
      row.contactAt,
      row.meetingAt,
      row.documentAt,
      row.activityAt,
      row.companyAt,
    ]
      .filter((value): value is Date => value !== null && value !== undefined)
      .map((value) => new Date(value).getTime());
    if (candidates.length === 0) return null;
    return new Date(Math.max(...candidates)).toISOString();
  }
}
