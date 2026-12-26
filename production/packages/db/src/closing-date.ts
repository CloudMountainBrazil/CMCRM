import { sql, type Kysely } from "kysely";
import type { Database } from "./types.js";

/**
 * Data em que cada negócio fechado conta (metas, Meu Dia, relatórios de fechamento, inteligência e saúde da
 * conta, sugestões de análise e IA): a
 * primeira entrada em etapa do MESMO tipo do desfecho atual. Perdido em novembro, reaberto e ganho
 * em dezembro conta em dezembro (manual do usuário: o ganho conta quando o negócio entrou em etapa
 * ganha). Ganho, reaberto e ganho de novo não tem regra escrita: segue o primeiro ganho. O
 * `coalesce` só vale para etapa que deixou de ser de fechamento depois de o negócio fechar.
 * É o dia do REGISTRO (`changed_at`), não a data de fechamento informada.
 */
export function closingDates(db: Kysely<Database>) {
  return db
    .selectFrom("opportunity_stage_history as osh")
    .innerJoin("opportunities as o", "o.id", "osh.opportunity_id")
    .innerJoin("stages as current_stage", "current_stage.id", "o.stage_id")
    .innerJoin("stages as closing_stage", "closing_stage.id", "osh.to_stage_id")
    .select([
      "osh.opportunity_id as opportunity_id",
      sql<Date>`coalesce(min(osh.changed_at) filter (where closing_stage.type = current_stage.type), min(osh.changed_at))`.as(
        "closed_at",
      ),
    ])
    .where("o.status", "in", ["ganha", "perdida"])
    .where("closing_stage.type", "in", ["ganha", "perdida"])
    .groupBy("osh.opportunity_id");
}
