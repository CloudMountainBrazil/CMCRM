import type { CnaeSecondaryEntry, EnrichedAddress } from "db";

/**
 * Sócio do quadro societário (QSA) publicado pela Receita Federal, na forma que este produto
 * usa. Fase 4 do doc 19 — os achados A03/A04 do inventário são sobre exatamente este objeto:
 * o `document` de uma pessoa jurídica é a **raiz de 8 dígitos**, não um CNPJ, e ele tem o
 * mesmo formato quando o sócio está no exterior. Quem separa os dois é `kind`, calculado por
 * `classifyPartner` a partir da qualificação e do país — nunca do tamanho do documento.
 */
export interface CnpjPartner {
  name: string;
  /** CPF **mascarado** (`***981437**`) para pessoa física; raiz de 8 dígitos para pessoa jurídica. */
  document: string | null;
  qualification: string | null;
  country: string | null;
  kind: "pessoa-fisica" | "pessoa-juridica-nacional" | "pessoa-juridica-exterior";
}

/** Resultado real de enriquecimento — mesmo shape persistido em `organizations`/`companies` (migration 0022) e devolvido pelos endpoints de preview. */
export interface CnpjEnrichmentResult {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  cnaeCode: string | null;
  cnaeDescription: string | null;
  cnaeSecondary: CnaeSecondaryEntry[];
  registrationStatus: string | null;
  legalNature: string | null;
  companySize: string | null;
  address: EnrichedAddress | null;
  /** Fase 4 (doc 19): quadro de sócios real, base das regras de grupo econômico. */
  partners: CnpjPartner[];
  /** `matriz` | `filial` | `null` — o que a Receita publica em `descricao_identificador_matriz_filial`. */
  branchType: "matriz" | "filial" | null;
  source: "brasilapi";
}
