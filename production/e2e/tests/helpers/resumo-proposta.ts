/**
 * Texto esperado de `opportunities.latest_proposal_summary` ("Proposta v1 • Enviada • R$ 180,00").
 *
 * Espelha `buildLatestProposalSummary` (apps/api/src/modules/proposals/proposal-summary.ts):
 * mesma chamada `toLocaleString("pt-BR", { style: "currency" })`, para que o e2e não carregue o
 * formato cru e quebre a cada mudança dele (CMCRM-048, CMCRM-F4-006). O e2e não importa código da
 * API (rootDir próprio), por isso o espelho; se o formatador mudar, mude aqui junto.
 *
 * Devolve RegExp: o Intl separa símbolo e valor com U+00A0, então todo espaço casa `\s`.
 */
export function resumoDePropostaEsperado(
  versao: number,
  rotuloDoStatus: string,
  moeda: string,
  total: number,
): RegExp {
  const valor = total.toLocaleString("pt-BR", { style: "currency", currency: moeda });
  const texto = `Proposta v${versao} • ${rotuloDoStatus} • ${valor}`;
  const escapado = texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escapado.replace(/\s+/g, "\\s+"), "u");
}
