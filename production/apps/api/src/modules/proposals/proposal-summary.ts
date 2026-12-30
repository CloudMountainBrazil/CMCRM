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
 * Mesmo resumo para a proposta que chegou do Pre-Sales: formatador único, mais a origem. `status`
 * é o status JÁ traduzido para o CRM (`STATUS_NO_CRM`).
 */
export function buildPresalesProposalSummary(
  version: number,
  status: string,
  currency: string,
  totalValue: number,
  tipo?: string | null,
  semPreco = false,
): string {
  // R2-07: proposta sem preço não anuncia "R$ 0,00", que diria que o negócio vale zero.
  if (semPreco || tipo === "technical") {
    const estado = status === "enviada" ? "Entregue pelo CMPCP" : "CMPCP";
    return `Proposta v${version} • ${estado} • ${tipo === "technical" ? "somente técnica" : "sem preço"}`;
  }
  // CRM-ENT: o PreSales ENTREGA a proposta ao CRM, quem a envia ao cliente é o vendedor. O status
  // `enviada` do CRM (que o funil e os relatórios leem) fica; o RÓTULO dela diz "Entregue".
  if (status === "enviada") {
    const total = totalValue.toLocaleString("pt-BR", { style: "currency", currency });
    return `Proposta v${version} • Entregue pelo CMPCP • ${total}`;
  }
  return `${buildLatestProposalSummary(version, status, currency, totalValue)} • CMPCP`;
}

/**
 * Resumo gravado entre a CMCRM-048 (08/11/2026) e a CMCRM-F4-006 (10/11/2026): código ISO solto
 * ANTES do símbolo ("Proposta v3 • Rascunho • BRL R$ 2.400,80"; o espaço após o símbolo é
 * U+00A0 no Intl, daí `\s`). O resumo de propostas do Pre-Sales ("BRL 2400.80 • Pre-Sales") não
 * casa — nunca teve símbolo.
 */
export const PADRAO_RESUMO_MOEDA_DUPLICADA = /^Proposta v(\d+) • .+ • [A-Z]{3} [^\d\s]+\s\d/u;

/**
 * Resumo cru que a integração com o Pre-Sales gravava até a CMCRM-F4-006b (11/11/2026):
 * "Proposta v1 • Enviada • BRL 2400.80 • Pre-Sales" (ISO + `toFixed(2)`, sem símbolo).
 */
export const PADRAO_RESUMO_CRU_DO_PRESALES =
  /^Proposta v(\d+) • .+ • [A-Z]{3} \d+(?:\.\d+)? • (?:Pre-Sales|CMPCP)$/u;
