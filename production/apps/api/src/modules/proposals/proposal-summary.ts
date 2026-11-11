/**
 * Texto de `opportunities.latest_proposal_summary` para propostas nascidas no CRM.
 *
 * Função pura, fora do `ProposalsService`, para que o serviço (que grava o resumo a cada mudança
 * da proposta) e o script `scripts/refazer-resumo-de-proposta.ts` (que conserta registros
 * gravados antes da CMCRM-F4-006) usem EXATAMENTE a mesma função — dois formatadores acabam
 * divergindo.
 */
const ROTULO_DO_STATUS: Record<string, string> = {
  rascunho: "Rascunho",
  // Fase 9, doc 10 §3: status interno, nunca client-settable via UpdateProposalDto — só ProposalsService.submitForSending grava.
  aguardando_aprovacao: "Aguardando aprovação",
  enviada: "Enviada",
  aceita: "Aceita",
  recusada: "Recusada",
};

export function buildLatestProposalSummary(
  version: number,
  status: string,
  currency: string,
  totalValue: number,
): string {
  // CMCRM-048 (QA F2): Intl pt-BR, símbolo e separador de milhar reais, não `toFixed(2)` cru.
  // CMCRM-F4-006 (QA F4): a moeda aparece UMA vez — o símbolo do Intl já a diz; prefixar o ISO
  // gerava "BRL R$ 2.400,80".
  const formattedTotal = totalValue.toLocaleString("pt-BR", { style: "currency", currency });
  return `Proposta v${version} • ${ROTULO_DO_STATUS[status] ?? status} • ${formattedTotal}`;
}

/**
 * Resumo gravado entre a CMCRM-048 (08/11/2026) e a CMCRM-F4-006 (10/11/2026): código ISO solto
 * ANTES do símbolo ("Proposta v3 • Rascunho • BRL R$ 2.400,80"; o espaço após o símbolo é
 * U+00A0 no Intl, daí `\s`). O resumo de propostas do Pre-Sales ("BRL 2400.80 • Pre-Sales") não
 * casa — nunca teve símbolo.
 */
export const PADRAO_RESUMO_MOEDA_DUPLICADA = /^Proposta v(\d+) • .+ • [A-Z]{3} [^\d\s]+\s\d/u;
