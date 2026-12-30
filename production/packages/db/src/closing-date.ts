import { sql, type Kysely } from "kysely";
import type { Database } from "./types.js";

/**
 * Data em que cada negócio fechado conta (metas, Meu Dia, relatórios de fechamento, inteligência e saúde da
 * conta, sugestões de análise e IA). Ganho: o ÚLTIMO ganho (decisão do dono, 26/12: reaberto e ganho de
 * novo conta no mês do novo ganho). Ganho é a entrada em etapa ganha vinda de fora dela, então passar de
 * uma etapa ganha para outra não muda a data. Perda: a primeira entrada em etapa perdida (sem decisão
 * sobre perder de novo). O `coalesce` final só vale para etapa que deixou de ser de fechamento depois de o
 * negócio fechar. É o dia do REGISTRO (`changed_at`), não a data de fechamento informada.
 */
export function closingDates(db: Kysely<Database>) {
  return db
    .selectFrom("opportunity_stage_history as osh")
    .innerJoin("opportunities as o", "o.id", "osh.opportunity_id")
    .innerJoin("stages as current_stage", "current_stage.id", "o.stage_id")
    .innerJoin("stages as closing_stage", "closing_stage.id", "osh.to_stage_id")
    .leftJoin("stages as from_stage", "from_stage.id", "osh.from_stage_id")
    .select([
      "osh.opportunity_id as opportunity_id",
      sql<Date>`coalesce(
        max(osh.changed_at) filter (where current_stage.type = 'ganha' and closing_stage.type = 'ganha' and from_stage.type is distinct from 'ganha'),
        min(osh.changed_at) filter (where closing_stage.type = current_stage.type),
        min(osh.changed_at)
      )`.as("closed_at"),
    ])
    .where("o.status", "in", ["ganha", "perdida"])
    .where("closing_stage.type", "in", ["ganha", "perdida"])
    .groupBy("osh.opportunity_id");
}
