import { Inject, Injectable } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import {
  closingDates,
  fusoDaOrganizacao,
  inicioDoPeriodo,
  mesNoFuso,
  whereOpportunityNotDeleted,
  withTenant,
  type Database,
  type TenantContext,
} from "db";
import { KYSELY_DB } from "../../db/db.module.js";
import {
  resolveOpportunityScopeCondition,
  resolveOpportunityViewer,
} from "../permissions/opportunity-scope.js";

export interface AnalysisSuggestion {
  key: string;
  title: string;
  /** Texto do cartão — montado por template a partir dos números reais, SEM LLM. */
  detail: string;
  direction: "alta" | "queda";
  /** `null` quando o mês anterior é zero: não há percentual a calcular. */
  changePct: number | null;
  /** Se a variação é boa para o negócio (perda que sobe não é). */
  good: boolean;
  currentValue: number;
  previousValue: number;
  /** O pedido que será enviado ao agente quando o usuário clicar — aí sim a IA redige. */
  prompt: string;
}

/** Variação mínima para o sinal virar cartão. Abaixo disso é ruído de mês curto, não fato. */
const MIN_CHANGE_PCT = 15;

/**
 * Sugestões de análise a partir do DADO REAL (doc 14 §2 Fase 6, escopo 3).
 *
 * ⚠ O §2 é literal sobre a divisão de trabalho: **"detecção determinística de variação; IA só
 * redige"**. Então a comparação mês corrente × mês anterior acontece aqui, no Postgres, e o
 * cartão que aparece na tela é texto de template com os números reais — custo zero, sempre
 * verdadeiro. O modelo só entra quando o usuário CLICA no cartão: aí ele recebe o pedido e
 * escreve a análise.
 *
 * Fazer o contrário (pedir sugestões ao modelo) custaria uma chamada por abertura de tela e
 * produziria sugestões que podem não corresponder a variação nenhuma — o oposto do princípio 5.
 */
@Injectable()
export class AnalysisSuggestionsService {
  constructor(@Inject(KYSELY_DB) private readonly db: Kysely<Database>) {}

  async list(
    tenantContext: TenantContext,
    viewerEmail: string,
    now = new Date(),
  ): Promise<AnalysisSuggestion[]> {
    const rows = await withTenant(this.db, tenantContext, async (trx) => {
      // Os números são da organização inteira: quem tem recorte de linhas não os recebe.
      const viewer = await resolveOpportunityViewer(trx, viewerEmail);
      if (await resolveOpportunityScopeCondition(trx, viewer)) return null;

      const fuso = await fusoDaOrganizacao(trx, tenantContext.organizationId);
      const currentStart = inicioDoPeriodo(mesNoFuso(now, fuso).primeiroDia, fuso);
      const previousStart = inicioDoPeriodo(mesNoFuso(now, fuso, -1).primeiroDia, fuso);

      const opportunities = await trx
        .selectFrom("opportunities")
        // Ganho e perda contam no mês do fechamento (`closingDates`), nunca no da última edição.
        .leftJoin(
          closingDates(trx).as("fechamento"),
          "fechamento.opportunity_id",
          "opportunities.id",
        )
        .$call(whereOpportunityNotDeleted)
        // CMPEX F7 (L7): aditivo fora de contagem e de ganho; entra só na receita líquida.
        .where("kind", "=", "standard")
        .select((eb) => [
          sql<number>`count(*) filter (where created_at >= ${currentStart.toISOString()})`.as(
            "createdCurrent",
          ),
          sql<number>`count(*) filter (where created_at >= ${previousStart.toISOString()} and created_at < ${currentStart.toISOString()})`.as(
            "createdPrevious",
          ),
          sql<number>`coalesce(sum(value) filter (where status = 'ganha' and currency = 'BRL' and fechamento.closed_at >= ${currentStart.toISOString()}), 0)`.as(
            "wonValueCurrent",
          ),
          sql<number>`coalesce(sum(value) filter (where status = 'ganha' and currency = 'BRL' and fechamento.closed_at >= ${previousStart.toISOString()} and fechamento.closed_at < ${currentStart.toISOString()}), 0)`.as(
            "wonValuePrevious",
          ),
          sql<number>`count(*) filter (where status = 'perdida' and fechamento.closed_at >= ${currentStart.toISOString()})`.as(
            "lostCurrent",
          ),
          sql<number>`count(*) filter (where status = 'perdida' and fechamento.closed_at >= ${previousStart.toISOString()} and fechamento.closed_at < ${currentStart.toISOString()})`.as(
            "lostPrevious",
          ),
          eb.val(1).as("one"),
        ])
        .executeTakeFirst();

      const meetings = await trx
        .selectFrom("meetings")
        .select([
          sql<number>`count(*) filter (where scheduled_at >= ${currentStart.toISOString()})`.as(
            "current",
          ),
          sql<number>`count(*) filter (where scheduled_at >= ${previousStart.toISOString()} and scheduled_at < ${currentStart.toISOString()})`.as(
            "previous",
          ),
        ])
        .executeTakeFirst();

      return { opportunities, meetings };
    });

    if (!rows) return [];

    const suggestions: AnalysisSuggestion[] = [];
    const push = (
      key: string,
      title: string,
      unit: "moeda" | "quantidade",
      current: number,
      previous: number,
      promptTemplate: (change: string) => string,
      lowerIsBetter = false,
    ) => {
      if (previous <= 0 && current <= 0) return;
      const changePct = previous === 0 ? 100 : ((current - previous) / previous) * 100;
      if (Math.abs(changePct) < MIN_CHANGE_PCT) return;
      const direction: "alta" | "queda" = changePct >= 0 ? "alta" : "queda";
      const semBase = previous === 0;
      const formatted = (value: number) =>
        unit === "moeda"
          ? `R$ ${value.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`
          : String(value);
      const changeLabel = semBase
        ? `de 0 para ${formatted(current)}`
        : `${Math.abs(changePct).toFixed(0)}%`;
      const good = lowerIsBetter ? direction === "queda" : direction === "alta";
      suggestions.push({
        key,
        title,
        detail: `${
          semBase
            ? `Nada no mês anterior; ${formatted(current)} neste mês.`
            : `${direction === "alta" ? "Subiu" : "Caiu"} ${changeLabel} em relação ao mês anterior (${formatted(previous)} → ${formatted(current)}).`
        } ${good ? "Vale entender o que funcionou." : "Vale entender a causa."}`,
        direction,
        changePct: semBase ? null : Number(changePct.toFixed(1)),
        good,
        currentValue: current,
        previousValue: previous,
        prompt: promptTemplate(changeLabel),
      });
    };

    const opportunities = rows.opportunities;
    if (opportunities) {
      push(
        "receita_ganha",
        "Receita ganha no mês",
        "moeda",
        Number(opportunities.wonValueCurrent ?? 0),
        Number(opportunities.wonValuePrevious ?? 0),
        (change) =>
          `A receita ganha no mês corrente variou ${change} em relação ao mês anterior. Analise o que explica essa variação: origem dos negócios ganhos, ticket médio, vendedores envolvidos e etapas do funil. Use dados reais.`,
      );
      push(
        "oportunidades_criadas",
        "Oportunidades criadas",
        "quantidade",
        Number(opportunities.createdCurrent ?? 0),
        Number(opportunities.createdPrevious ?? 0),
        (change) =>
          `A criação de oportunidades variou ${change} entre o mês anterior e o corrente. Analise a geração de demanda por origem de lead e o retrato atual do pipeline.`,
      );
      push(
        "perdas",
        "Negócios perdidos",
        "quantidade",
        Number(opportunities.lostCurrent ?? 0),
        Number(opportunities.lostPrevious ?? 0),
        (change) =>
          `O número de negócios perdidos variou ${change} em relação ao mês anterior. Analise onde as perdas se concentram no funil e o que a higiene do pipeline mostra sobre isso.`,
        true,
      );
    }

    if (rows.meetings) {
      push(
        "reunioes",
        "Reuniões realizadas",
        "quantidade",
        Number(rows.meetings.current ?? 0),
        Number(rows.meetings.previous ?? 0),
        (change) =>
          `O volume de reuniões variou ${change} em relação ao mês anterior. Analise a atividade por vendedor no período e relacione com o pipeline aberto de cada um.`,
      );
    }

    // Sem base vai primeiro, como antes (valia 100%).
    return suggestions.sort((a, b) => Math.abs(b.changePct ?? 100) - Math.abs(a.changePct ?? 100));
  }
}
