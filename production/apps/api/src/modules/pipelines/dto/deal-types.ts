import type { DealType } from "db";

/**
 * Tipos de negócio (doc 14 §2 Fase 5 escopo 2, decisão D19). Enum de código, **não**
 * `taxonomy_terms` — a justificativa está no cabeçalho da migration 0052: `deal_type` escolhe
 * o pipeline de destino, e um termo desativado deixaria um tipo de negócio sem destino
 * (§4.3 item 31). Mantenha em sincronia com o check `pipelines_deal_type_ck` /
 * `opportunities_deal_type_ck`.
 */
export const DEAL_TYPES = ["nova_venda", "renovacao", "expansao"] as const;

export const DEAL_TYPE_LABEL: Record<DealType, string> = {
  nova_venda: "Nova venda",
  renovacao: "Renovação",
  expansao: "Expansão",
};

export function isDealType(value: unknown): value is DealType {
  return typeof value === "string" && (DEAL_TYPES as readonly string[]).includes(value);
}
