import type { CnpjEnrichmentResult } from "./cnpj-enrichment.types.js";

/**
 * Colunas de `companies` que o enriquecimento por CNPJ preenche na CRIAÇÃO. Um ponto só, usado
 * pela tela (`CompaniesService.create`) e pela integração F3 (`PresalesInboundService.criarEmpresa`):
 * duas cópias da lista foi o que deixou a empresa criada pela integração sem nome fantasia.
 *
 * `null` (fonte fora do ar, CNPJ sem retorno) devolve as mesmas colunas vazias que o insert
 * já gravava — empresa nasce sem enriquecimento, e `enriched_at` nulo a marca como pendente.
 */
export function companyColumnsFromEnrichment(enrichment: CnpjEnrichmentResult | null) {
  return {
    partners: JSON.stringify(enrichment?.partners ?? []),
    cnae_code: enrichment?.cnaeCode ?? null,
    cnae_description: enrichment?.cnaeDescription ?? null,
    cnae_secondary: JSON.stringify(enrichment?.cnaeSecondary ?? []),
    registration_status: enrichment?.registrationStatus ?? null,
    legal_nature: enrichment?.legalNature ?? null,
    company_size: enrichment?.companySize ?? null,
    address: enrichment?.address ? JSON.stringify(enrichment.address) : null,
    enrichment_source: enrichment?.source ?? null,
    enriched_at: enrichment ? new Date().toISOString() : null,
  };
}
