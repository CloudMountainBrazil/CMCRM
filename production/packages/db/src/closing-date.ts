import { sql, type Kysely } from "kysely";
import type { Database } from "./types.js";

/**
 * Data em que cada negócio fechado conta (metas, painel, Meu Dia, relatórios, inteligência e saúde da
 * conta, sugestões de análise e IA). Ganho: o ÚLTIMO ganho (decisão do dono, 26/12: reaberto e ganho de
 * novo conta no mês do novo ganho). Ganho é a entrada em etapa ganha vinda de fora dela, então passar de
 * uma etapa ganha para outra não muda a data. Desse ganho vale a DATA EFETIVA confirmada da venda (dono,
 * 30/12: `opportunity_win_dates`, a linha mais nova), ao meio-dia UTC (mesmo dia em qualquer fuso do
 * Brasil), sem passar de agora; sem confirmação, o dia do registro (`changed_at`). Perda: a primeira
 * entrada em etapa perdida (sem decisão sobre perder de novo). O `coalesce` final só vale para etapa que
 * deixou de ser de fechamento depois de o negócio fechar.
 */
export function closingDates(db: Kysely<Database>) {
  return db
    .selectFrom("opportunity_stage_history as osh")
    .innerJoin("opportunities as o", "o.id", "osh.opportunity_id")
    .innerJoin("stages as current_stage", "current_stage.id", "o.stage_id")
    .innerJoin("stages as closing_stage", "closing_stage.id", "osh.to_stage_id")
    .leftJoin("stages as from_stage", "from_stage.id", "osh.from_stage_id")
    .leftJoin(
      sql<{ history_id: string; effective_date: Date }>`(
        select distinct on (history_id) history_id, effective_date
        from opportunity_win_dates
        order by history_id, recorded_at desc
      )`.as("venda"),
      (join) => join.onRef("venda.history_id", "=", "osh.id"),
    )
    .select([
      "osh.opportunity_id as opportunity_id",
      sql<Date>`coalesce(
        (array_agg(
          case when venda.effective_date is null then osh.changed_at
               else least((venda.effective_date + time '12:00') at time zone 'UTC', now()) end
          order by osh.changed_at desc
        ) filter (where current_stage.type = 'ganha' and closing_stage.type = 'ganha' and from_stage.type is distinct from 'ganha'))[1],
        min(osh.changed_at) filter (where closing_stage.type = current_stage.type),
        min(osh.changed_at)
      )`.as("closed_at"),
    ])
    .where("o.status", "in", ["ganha", "perdida"])
    .where("closing_stage.type", "in", ["ganha", "perdida"])
    .groupBy("osh.opportunity_id");
}
