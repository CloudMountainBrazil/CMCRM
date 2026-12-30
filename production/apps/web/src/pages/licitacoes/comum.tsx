import type { Orcamento, FonteDaLicitacao, LicitacaoResumo } from "../../api/licitacoes.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { formatEventDate, formatEventDateTime } from "../../shared/datetime.js";

export const BOTAO =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45";
export const BOTAO_PRINCIPAL =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45";
export const BLOCO = "rounded-lg border border-border bg-surface p-4";

const NOME_DA_FONTE: Record<string, string> = {
  pncp: "PNCP",
  rs: "Portal do RS",
  pb: "Portal da PB",
  pe: "Portal de PE",
  ba: "Portal da BA",
  rj: "Portal do RJ",
  es: "Portal do ES",
  manual: "Informada à mão",
  arquivo: "Arquivo",
  fornecedores: "Portal de fornecedores",
};
export const nomeDaFonte = (fonte: string) => NOME_DA_FONTE[fonte] ?? fonte.toUpperCase();

/** Fonte e data do dado, uma linha por fonte. */
export function Fontes({ fontes }: { fontes: FonteDaLicitacao[] }) {
  if (fontes.length === 0) return <span className="text-text-muted">Sem fonte registrada</span>;
  return (
    <span className="flex flex-col">
      {fontes.map((f) => (
        <span key={`${f.fonte}:${f.referencia}`}>
          {nomeDaFonte(f.fonte)}
          <span className="text-text-muted"> · dado de {formatEventDate(f.dadosDe)}</span>
          {f.licenca ? (
            <span className="block text-text-muted" title={f.atribuicao ?? undefined}>
              Licença: {f.licenca}
            </span>
          ) : null}
        </span>
      ))}
    </span>
  );
}

export function textoDoOrcamento(o: Orcamento): string {
  if (o.situacao === "sigiloso") return "Sigiloso";
  if (o.situacao === "desconhecido" || o.valor === null) return "Não informado";
  return formatCurrencyExactBRL(o.valor);
}

export const identificacao = (l: { numero: string | null; processo: string | null; ano: number }) =>
  [
    l.numero ? `Edital ${l.numero}` : null,
    l.processo ? `Processo ${l.processo}` : null,
    String(l.ano),
  ]
    .filter(Boolean)
    .join(" · ");

export const quando = (data: string | null) => (data ? formatEventDateTime(data) : "—");

/** Quanto falta para o prazo de proposta, no calendário de Brasília. Longe ou passado não avisa. */
export function avisoDePrazo(data: string | null, agora = new Date()): string | null {
  if (!data) return null;
  const fim = new Date(data);
  if (fim.getTime() <= agora.getTime()) return "Prazo encerrado";
  const dia = (d: Date) =>
    Date.parse(d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }));
  const dias = Math.round((dia(fim) - dia(agora)) / 86_400_000);
  if (dias === 0) return "Vence hoje";
  if (dias === 1) return "Vence amanhã";
  return dias <= 7 ? `Vence em ${dias} dias` : null;
}

export function Prazo({ l }: { l: LicitacaoResumo }) {
  if (!l.prazoProposta) return <span className="text-text-muted">A confirmar</span>;
  // Suspensa, anulada ou revogada não tem prazo correndo.
  const aviso = l.situacao === "divulgada" ? avisoDePrazo(l.prazoProposta) : null;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="whitespace-nowrap">{quando(l.prazoProposta)}</span>
      {aviso ? (
        <span
          className={`${SELO} ${aviso === "Prazo encerrado" ? "border-border-strong text-text-muted" : "border-warning text-warning"}`}
        >
          {aviso}
        </span>
      ) : null}
    </span>
  );
}

const SELO =
  "inline-flex w-fit items-center rounded-full border px-2 py-0.5 type-aux font-semibold";
const SITUACAO = { suspensa: "Suspensa", anulada: "Anulada", revogada: "Revogada" } as const;

export function Selos({ l }: { l: LicitacaoResumo }) {
  return (
    <span className="flex flex-wrap gap-1">
      {l.situacao === "divulgada" ? null : (
        <span className={`${SELO} border-danger text-danger`}>{SITUACAO[l.situacao]}</span>
      )}
      {l.mudou ? <span className={`${SELO} border-warning text-warning`}>Edital mudou</span> : null}
      {l.temDuvida ? (
        <span className={`${SELO} border-warning text-warning`}>Pode ser repetida</span>
      ) : null}
    </span>
  );
}
