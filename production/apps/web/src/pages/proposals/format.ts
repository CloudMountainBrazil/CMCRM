import type { CbsIbsDto, ProposalStatus } from "../../api/proposals.js";

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  rascunho: "Rascunho",
  aguardando_aprovacao: "Aguardando aprovação",
  enviada: "Enviada",
  aceita: "Aceita",
  recusada: "Recusada",
};

/** Rótulo do status que o CRM mostra para a proposta que o Pre-Sales entregou (CRM-ENT). */
export const ROTULO_DE_ENTREGUE_PELO_PRESALES = "Entregue pelo CMPCP";

/** Número que a tela mostra: o da versão do Pre-Sales para a proposta entregue por ele (CRM-FINAL2). */
export function versaoExibida(proposta: {
  version: number;
  origin?: "crm" | "presales";
  presalesVersion?: number | null;
}): number {
  return proposta.origin === "presales" && proposta.presalesVersion
    ? proposta.presalesVersion
    : proposta.version;
}

const ROTULO_DO_ESTADO_NO_PRESALES: Record<string, string> = {
  draft: "Rascunho",
  in_approval: "Em aprovação no CMPCP",
  approved: "Aprovada no CMPCP",
  revised: "Em revisão no CMPCP",
  rejected: "Reprovada no CMPCP",
};

/**
 * O rótulo de exibição. O valor do status (`enviada`) não muda — funil, relatórios e automações
 * leem esse valor —, mas uma proposta que veio do Pre-Sales NÃO foi enviada ao cliente por ninguém:
 * ela foi ENTREGUE ao CRM, e quem fala com o cliente é o vendedor. Enquanto não foi entregue, o
 * rótulo é o estado que o Pre-Sales vive (CRM-FINAL2: `presalesEstado`, envelope + eventos).
 */
export function rotuloDoStatusDaProposta(proposta: {
  status: ProposalStatus;
  origin?: "crm" | "presales";
  presalesEstado?: string | null;
}): string {
  if (proposta.origin === "presales" && proposta.status === "enviada") {
    return ROTULO_DE_ENTREGUE_PELO_PRESALES;
  }
  if (
    proposta.origin === "presales" &&
    (proposta.status === "rascunho" || proposta.status === "aguardando_aprovacao") &&
    proposta.presalesEstado &&
    ROTULO_DO_ESTADO_NO_PRESALES[proposta.presalesEstado]
  ) {
    return ROTULO_DO_ESTADO_NO_PRESALES[proposta.presalesEstado] as string;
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
export function resumoDaProposta(resumo: string, presalesEstado?: string | null): string {
  const rotuloVivo = presalesEstado ? ROTULO_DO_ESTADO_NO_PRESALES[presalesEstado] : undefined;
  if (rotuloVivo) {
    // CRM-FINAL4: o texto gravado só conhece o envelope (`approved` gravava "Rascunho"); o estado
    // vivo é o mesmo que a aba Propostas mostra. Só vale para o resumo de proposta do Pre-Sales.
    const doPresales = resumo.match(
      /^(Proposta v\d+) • (?:Rascunho|Aguardando aprovação) • (.+?) • (?:Pre-Sales|CMPCP)$/u,
    );
    if (doPresales) return `${doPresales[1]} • ${rotuloVivo} • ${doPresales[2]}`;
  }
  return resumo.replace(
    /^(Proposta v\d+) • Enviada • (.+) • (?:Pre-Sales|CMPCP)$/u,
    `$1 • ${ROTULO_DE_ENTREGUE_PELO_PRESALES} • $2`,
  );
}

/** Percentual como o número que é: "27,65%", "18%" — duas casas no máximo, sem zeros de sobra. */
export function formatarPercentual(valor: string | number): string {
  const n = Number(valor);
  return Number.isFinite(n)
    ? `${n.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`
    : String(valor);
}

/**
 * CRM-ENT2: o detalhe dos impostos de um item ("ICMS 18% · IPI 5% · PIS/COFINS 9,25% · ISS 2% ·
 * com ST"). Só o que veio: imposto ausente não vira "0%", porque zero é um imposto de verdade.
 * Devolve null quando não há detalhe nenhum.
 */
export function detalheDeImpostos(
  taxes:
    | {
        icms?: number;
        ipi?: number;
        ipi_value?: number;
        pis_cofins?: number;
        iss?: number;
        st?: boolean;
      }
    | null
    | undefined,
  currency = "BRL",
): string | null {
  if (!taxes) return null;
  const partes: string[] = [];
  if (taxes.icms !== undefined) partes.push(`ICMS ${formatarPercentual(taxes.icms)}`);
  // O valor é o que o CMPCP mandou; proposta sem ele mostra só o percentual.
  const valorDoIpi =
    taxes.ipi_value === undefined ? null : formatarMoeda(taxes.ipi_value, currency);
  if (taxes.ipi !== undefined) {
    const sufixo = valorDoIpi === null ? "" : ` (${valorDoIpi})`;
    partes.push(`IPI ${formatarPercentual(taxes.ipi)}${sufixo}`);
  } else if (valorDoIpi !== null) {
    partes.push(`IPI ${valorDoIpi}`);
  }
  if (taxes.pis_cofins !== undefined) {
    partes.push(`PIS/COFINS ${formatarPercentual(taxes.pis_cofins)}`);
  }
  if (taxes.iss !== undefined) partes.push(`ISS ${formatarPercentual(taxes.iss)}`);
  if (taxes.st !== undefined) partes.push(taxes.st ? "com substituição tributária" : "sem ST");
  return partes.length > 0 ? partes.join(" · ") : null;
}

/** LOTE24: "CBS R$ x · IBS R$ y (estado R$ a, município R$ b)". Nunca soma nada ao preço. */
export function valoresDeCbsIbs(v: CbsIbsDto, currency = "BRL"): string {
  const partes = [
    ["estado", v.ibs_uf],
    ["município", v.ibs_mun],
  ]
    .filter((p): p is [string, number] => p[1] !== undefined)
    .map(([nome, valor]) => `${nome} ${formatarMoeda(valor, currency)}`);
  const reparticao = partes.length ? ` (${partes.join(", ")})` : "";
  return `CBS ${formatarMoeda(v.cbs, currency)} · IBS ${formatarMoeda(v.ibs, currency)}${reparticao}`;
}

export function situacaoDoCbsIbs(v: Pick<CbsIbsDto, "marca">): string {
  return v.marca === "soma ao preco" ? "já incluídos no preço" : "só informação, fora do preço";
}

/** Em centavos; linha sem o campo conta como zero, porque o CMPCP não manda total parcial. */
export function somaDasLinhasDiverge(
  total: CbsIbsDto,
  linhas: ReadonlyArray<{ ibsCbs?: CbsIbsDto | null }>,
): boolean {
  const centavos = (n: number | undefined) => Math.round((n ?? 0) * 100);
  return (["cbs", "ibs"] as const).some(
    (k) => linhas.reduce((s, l) => s + centavos(l.ibsCbs?.[k]), 0) !== centavos(total[k]),
  );
}
