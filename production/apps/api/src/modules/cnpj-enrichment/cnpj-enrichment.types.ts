import type { CnaeSecondaryEntry, EnrichedAddress } from "db";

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
  source: "brasilapi";
}
