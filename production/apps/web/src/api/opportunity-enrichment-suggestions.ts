import { apiGet, apiPatch, apiPost } from "./client.js";

/**
 * Fase 2 do roadmap, tarefa C2 — revisão do enriquecimento da oportunidade por edital.
 *
 * `field`: mesmos nomes de `ProjectSheet` (`apps/api/.../presales-sheet.ts`) — `vertical` |
 * `description` | `deadline` | `procurement_modality` | `procurement_subtype` — mais `risks`
 * (campo que já existe em `opportunities`, alimentado também pelo enriquecimento de CNPJ).
 * `status`: `'sugerido'` (pendente) | `'aceito'` | `'rejeitado'` | `'superada'` (uma sugestão
 * nova do mesmo campo chegou antes desta ser revisada).
 */
export type EnrichmentSuggestionField =
  | "vertical"
  | "subvertical"
  | "description"
  | "deadline"
  | "procurement_modality"
  | "procurement_subtype"
  | "risks";

export type EnrichmentSuggestionStatus = "sugerido" | "aceito" | "rejeitado" | "superada";

export interface EnrichmentSuggestionDto {
  id: string;
  field: EnrichmentSuggestionField;
  value: string;
  /** Valor atual da oportunidade para este campo — `string[]` só quando `field === "risks"`. */
  currentValue: string | string[] | null;
  status: EnrichmentSuggestionStatus;
  source: "ia" | "cnpj";
  model: string | null;
  documentId: string | null;
  aiRunId: string | null;
  /** Gravado só quando `status === "aceito"` e `field` é escalar — para o desfazer. */
  previousValue: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface EnrichmentSuggestionsListDto {
  /**
   * Mesma capacidade de `BusinessWriteGuard` (decisão do dono C2-2) — a tela esconde os
   * botões de decisão quando `false`, em vez de deixar clicar e descobrir por um 403.
   */
  canDecide: boolean;
  suggestions: EnrichmentSuggestionDto[];
}

export function listEnrichmentSuggestions(
  opportunityId: string,
): Promise<EnrichmentSuggestionsListDto> {
  return apiGet<EnrichmentSuggestionsListDto>(
    `/opportunities/${opportunityId}/enrichment-suggestions`,
  );
}

export function decideEnrichmentSuggestion(
  opportunityId: string,
  suggestionId: string,
  decision: "aceito" | "rejeitado",
): Promise<EnrichmentSuggestionDto> {
  return apiPatch<EnrichmentSuggestionDto>(
    `/opportunities/${opportunityId}/enrichment-suggestions/${suggestionId}/decidir`,
    { decision },
  );
}

export function undoEnrichmentSuggestion(
  opportunityId: string,
  suggestionId: string,
): Promise<EnrichmentSuggestionDto> {
  return apiPost<EnrichmentSuggestionDto>(
    `/opportunities/${opportunityId}/enrichment-suggestions/${suggestionId}/desfazer`,
  );
}
