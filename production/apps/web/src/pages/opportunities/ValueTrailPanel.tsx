import { formatEventTimestamp } from "../../shared/datetime.js";
import { AccountCard, CardEmpty } from "../../shared/DetailCard.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { listValueTrail, type ValueTrailEntryDto } from "../../api/value-trail.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { formatDecimalBR } from "../../shared/number.js";

/**
 * F4 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` (D21) — a trilha de valor da
 * oportunidade.
 *
 * ## Por que ela aparece na Visão geral, e não numa aba
 *
 * Porque ela explica o número que está logo acima dela. A D21 decidiu que o valor vindo do
 * Pre-Sales SOBRESCREVE o do vendedor; sem a trilha ao lado, o vendedor abre a oportunidade um dia
 * depois e encontra um valor diferente do que ele digitou, sem nada dizendo quem o mudou. Esconder
 * isso atrás de mais um clique seria transformar uma explicação em uma investigação.
 */

const ROTULO_DA_ORIGEM: Record<ValueTrailEntryDto["source"], string> = {
  vendedor: "vendedor",
  ia: "IA",
  pricing: "precificação no CMPCP",
  proposal: "proposta do CMPCP",
};

const ROTULO_DO_IMPOSTO = {
  incluido: "impostos incluídos",
  nao_incluido: "impostos não incluídos",
  nao_informado: "impostos não informados",
} as const;

/** Situação da proposta no CMPCP, como a nota a grava. */
const SITUACAO_NA_NOTA: Record<string, string> = {
  draft: "rascunho",
  generated: "elaborada",
  approved: "aprovada",
  // O CMPCP entrega ao CRM; quem fala com o cliente é o vendedor.
  sent: "entregue pelo CMPCP",
  accepted: "aceita",
  rejected: "recusada",
  expired: "vencida",
};

/** A nota gravada leva o identificador do CMPCP; a tela mostra só o que a pessoa lê. */
export function notaLegivel(nota: string): string {
  return nota
    .replace(
      /^proposta \S+ v(\d+) \(([a-z_]+)\)/,
      (_, v: string, s: string) => `Proposta v${v} (${SITUACAO_NA_NOTA[s] ?? "no CMPCP"})`,
    )
    .replace(/^proposta \S+ v(\d+)/, "Proposta v$1");
}

function moedaAnterior(entrada: ValueTrailEntryDto): string {
  return entrada.previousCurrency ?? entrada.currency;
}

function variacao(entrada: ValueTrailEntryDto): string {
  if (entrada.previousValue === null) return "primeiro valor registrado";
  // Percentual entre moedas diferentes não mede nada.
  if (entrada.previousCurrency) return "moeda alterada";
  const delta = entrada.newValue - entrada.previousValue;
  if (entrada.previousValue === 0) return delta >= 0 ? "saiu de zero" : "";
  const pct = (delta / entrada.previousValue) * 100;
  const sinal = delta >= 0 ? "+" : "−";
  return `${sinal}${formatDecimalBR(Math.abs(pct), 1)}%`;
}

export function ValueTrailPanel({ opportunityId }: { opportunityId?: string }) {
  const {
    data: entradas,
    loading,
    error,
  } = useAsyncData<ValueTrailEntryDto[]>(
    () => (opportunityId ? listValueTrail(opportunityId) : Promise.resolve([])),
    [opportunityId],
  );

  if (!opportunityId) return null;

  return (
    <AccountCard title="Trilha de valor">
      {error ? <InlineError message={error.message} /> : null}
      {loading ? (
        <p className="font-sans type-aux text-text-muted">Carregando…</p>
      ) : !entradas || entradas.length === 0 ? (
        /*
         * Estado vazio com o motivo escrito, e não uma tabela em branco: uma oportunidade criada
         * antes desta fase não tem trilha nenhuma, e isso é diferente de "o valor nunca mudou".
         */
        <CardEmpty>
          Nenhuma mudança de valor registrada. A trilha começa a partir da próxima alteração — ou da
          primeira precificação vinda do CMPCP.
        </CardEmpty>
      ) : (
        <ol data-testid="trilha-de-valor" className="flex flex-col gap-1.5">
          {entradas.map((entrada) => (
            <li key={entrada.id} className="flex flex-col gap-0.5 border-l-2 border-border pl-2.5">
              <span className="font-sans type-aux text-text">
                {entrada.previousValue === null
                  ? formatCurrencyExactBRL(entrada.newValue, entrada.currency)
                  : `${formatCurrencyExactBRL(entrada.previousValue, moedaAnterior(entrada))} → ${formatCurrencyExactBRL(entrada.newValue, entrada.currency)}`}{" "}
                <span className="text-text-muted">({variacao(entrada)})</span>
              </span>
              <span className="font-sans type-aux text-text-muted">
                {ROTULO_DA_ORIGEM[entrada.source]}
                {entrada.taxStatus ? ` · ${ROTULO_DO_IMPOSTO[entrada.taxStatus]}` : ""}
                {entrada.changedByName ? ` · ${entrada.changedByName}` : ""}
                {/*
                  A etapa é a do INSTANTE do fato, guardada por nome junto do id: renomear a etapa
                  amanhã não pode reescrever o que se sabia ontem, e é esse par (valor, etapa
                  daquele momento) que sustenta o KPI por etapa.
                */}
                {entrada.stageName ? ` · em ${entrada.stageName}` : ""} ·{" "}
                {formatEventTimestamp(entrada.occurredAt)}
              </span>
              {entrada.note ? (
                <span className="font-sans type-aux text-text-muted">
                  {notaLegivel(entrada.note)}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </AccountCard>
  );
}
