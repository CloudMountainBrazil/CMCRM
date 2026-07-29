import { Priority } from "design-system";
import type { Recommendation } from "mock-data";
import { cx } from "./cx";

export interface RecommendationRowProps {
  recommendation: Recommendation;
  recordLabel: string;
  onOpen: () => void;
  onDismiss: () => void;
  onExecute: () => void;
}

const priorityBorderClass: Record<Recommendation["priority"], string> = {
  alta: "border-l-danger",
  media: "border-l-warning",
  baixa: "border-l-neutral-300",
};

/*
 * Linha da fila de Recomendações (doc 05 §9.2) — abrir/adiar-ignorar/executar
 * são 3 dos 8 handlers de interação obrigatórios. Empilha em 2 linhas até o
 * breakpoint `sm` (`sm:contents` faz o wrapper "desaparecer" e seus filhos
 * virarem itens diretos do flex row original) — a versão original em uma
 * linha só causava texto sobreposto em 390px (o título/motivo sem espaço
 * para encolher invadia visualmente os botões de ação, que vêm depois no
 * DOM e pintam por cima); achado real da validação visual desta fase
 * (screenshot em 390×844, viola o critério "nenhum texto sobreposto" do doc
 * 05 §15 item 3).
 */
export function RecommendationRow({ recommendation, recordLabel, onOpen, onDismiss, onExecute }: RecommendationRowProps) {
  const dismissLabel = recommendation.dismissKind === "adiar" ? "Adiar" : "Ignorar";
  return (
    <div
      data-recommendation-id={recommendation.id}
      className={cx(
        "flex flex-col gap-1.5 border-b border-l-[3px] border-border px-3 py-2 last:border-b-0 hover:bg-neutral-50",
        "sm:flex-row sm:items-center sm:gap-2.5 sm:py-1.5",
        priorityBorderClass[recommendation.priority],
      )}
    >
      <div className="flex items-center gap-2.5">
        <Priority level={recommendation.priority} className="w-[42px] flex-shrink-0" />
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left sm:flex-row sm:items-baseline sm:gap-2"
        >
          <span className="font-sans text-xs font-semibold text-text sm:whitespace-nowrap">{recommendation.title}</span>
          <span className="truncate font-sans text-[11px] text-text-muted">
            <span className="font-bold text-accent" aria-hidden="true">
              ◆
            </span>{" "}
            {recommendation.reason}
          </span>
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 pl-[52px] sm:contents sm:pl-0">
        <span className="truncate font-sans text-[11px] text-text-soft sm:w-[100px] sm:flex-shrink-0 sm:text-right">{recordLabel}</span>
        <div className="flex flex-shrink-0 gap-1.5">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded border border-border px-2 py-1 font-sans text-[11px] font-medium text-text-soft hover:bg-neutral-100"
          >
            {dismissLabel}
          </button>
          <button
            type="button"
            onClick={onExecute}
            className="rounded bg-accent px-2 py-1 font-sans text-[11px] font-semibold text-accent-contrast hover:bg-accent-hover"
          >
            {recommendation.actionLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
