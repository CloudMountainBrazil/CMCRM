import { ApiProperty } from "@nestjs/swagger";
import { IsIn } from "class-validator";

/**
 * Corpo de `PATCH /opportunities/:opportunityId/enrichment-suggestions/:suggestionId/decidir`
 * (Fase 2, tarefa C2, decisão do dono C2-3: decisão explícita, nunca por omissão).
 * `'aceito'`/`'rejeitado'` são os mesmos valores do `check` de `status` em
 * `opportunity_enrichment_suggestions` (migration 0086) — nunca `'sugerido'`/`'superada'`, que
 * não são decisões humanas.
 */
export class DecideEnrichmentSuggestionDto {
  @ApiProperty({ enum: ["aceito", "rejeitado"] })
  @IsIn(["aceito", "rejeitado"])
  decision!: "aceito" | "rejeitado";
}
