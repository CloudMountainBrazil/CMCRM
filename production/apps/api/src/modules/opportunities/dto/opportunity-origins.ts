import { LEAD_ORIGINS } from "../../leads/dto/create-lead.dto.js";

/**
 * CMCRM-014 (QA E2E 08/11/2026, D-LEGADO do dono 08/11/2026): `opportunities.origin` aceitava
 * texto livre, e "Indicacao" e "Indicação" virão duas chaves distintas na pizza de origem (Meu
 * Dia) e no agrupamento de Relatórios — a mesma origem contada duas vezes. Lista fechada na
 * escrita a partir de agora, mesma disciplina que `LEAD_ORIGINS` já aplica a `leads.origin`
 * (doc 14 Fase 4, `assertTaxonomyTerm`/`CreateLeadDto`).
 *
 * `LEAD_ORIGINS` + `"lead-convertido"`: `LeadsService.convert()` sempre grava
 * `origin: "lead-convertido"` na oportunidade nascida de um lead (não copia a origem do lead —
 * decisão anterior a esta unidade, fora de escopo mudar aqui), então o valor tem que estar na
 * lista fechada ou a própria conversão de lead quebraria.
 */
export const OPPORTUNITY_ORIGINS = [...LEAD_ORIGINS, "lead-convertido"] as const;

export type OpportunityOrigin = (typeof OPPORTUNITY_ORIGINS)[number];

/**
 * Rótulo pt-BR por slug — usado onde a origem aparece para humano (ficha da oportunidade,
 * pizza de origem do Meu Dia, distribuição por origem de Relatórios). Mesmos rótulos de
 * `TAXONOMY_SEEDS.lead_origin` (`organizations/taxonomy.seed.ts`), para a origem de uma
 * oportunidade convertida de lead e a origem de um lead usarem a mesma palavra.
 */
export const OPPORTUNITY_ORIGIN_LABEL: Record<OpportunityOrigin, string> = {
  whatsapp: "WhatsApp",
  formulario: "Formulário",
  email: "E-mail",
  evento: "Evento",
  indicacao: "Indicação",
  importacao: "Importação",
  api: "API",
  integracao: "Integração",
  manual: "Manual",
  "lead-convertido": "Convertido de lead",
};

export function opportunityOriginLabel(origin: string | null): string | null {
  if (origin === null) return null;
  return (OPPORTUNITY_ORIGIN_LABEL as Record<string, string>)[origin] ?? origin;
}
