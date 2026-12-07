import type { ProposalStatus } from "../../api/proposals.js";

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  rascunho: "Rascunho",
  aguardando_aprovacao: "Aguardando aprovação",
  enviada: "Enviada",
  aceita: "Aceita",
  recusada: "Recusada",
};

/** Rótulo do status que o CRM mostra para a proposta que o Pre-Sales entregou (CRM-ENT). */
export const ROTULO_DE_ENTREGUE_PELO_PRESALES = "Entregue pelo Pre-Sales";

/**
 * O rótulo de exibição. O valor do status (`enviada`) não muda — funil, relatórios e automações
 * leem esse valor —, mas uma proposta que veio do Pre-Sales NÃO foi enviada ao cliente por ninguém:
 * ela foi ENTREGUE ao CRM, e quem fala com o cliente é o vendedor.
 */
export function rotuloDoStatusDaProposta(proposta: {
  status: ProposalStatus;
  origin?: "crm" | "presales";
}): string {
  if (proposta.origin === "presales" && proposta.status === "enviada") {
    return ROTULO_DE_ENTREGUE_PELO_PRESALES;
  }
  return PROPOSAL_STATUS_LABEL[proposta.status];
}

/** Dinheiro na moeda DA PROPOSTA (não força R$), sem abreviar: é o número que o cliente vê. */
export function formatarMoeda(valor: number, moeda: string): string {
  try {
    return valor.toLocaleString("pt-BR", { style: "currency", currency: moeda });
  } catch {
    return `${moeda} ${valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}

/** Quantidade como o número que é: "2", "1,5" — sem os zeros do `numeric` do Postgres. */
export function formatarQuantidade(valor: string | number): string {
  const n = Number(valor);
  return Number.isFinite(n)
    ? n.toLocaleString("pt-BR", { maximumFractionDigits: 3 })
    : String(valor);
}

/**
 * O resumo que a oportunidade guarda é texto gravado. Linhas gravadas antes do CRM-ENT dizem
 * "Enviada" para a proposta do Pre-Sales; a tela reescreve para o rótulo certo.
 */
export function resumoDaProposta(resumo: string): string {
  return resumo.replace(
    /^(Proposta v\d+) • Enviada • (.+) • Pre-Sales$/u,
    `$1 • ${ROTULO_DE_ENTREGUE_PELO_PRESALES} • $2`,
  );
}
