import type { TodayRecommendationDto } from "../../api/today.js";
import { formatConfidence } from "./format.js";

export interface RecommendationRowProps {
  recommendation: TodayRecommendationDto;
  recordLabel: string;
  onOpen: () => void;
  onDismiss: () => void;
  onExecute: () => void;
}

/**
 * Linha da fila de Recomendações (doc 12 §3 Fase 2) — adaptada de
 * `prototype/apps/web/src/pages/today/RecommendationRow.tsx`: o agente real
 * (`qualidade-crm`, Fase 10 do Gate F) não emite um campo de prioridade — mostrar um badge
 * "Alta/Média/Baixa" fabricado violaria a disciplina de não inventar dado (doc 10 §2 item 9).
 * No lugar, mostra a confiança real do modelo (`ai_runs.confidence`) quando disponível.
 * "Executar"/"Ignorar" chamam a decisão real (`PATCH /approvals/:id/items/:itemId`,
 * aprovado/rejeitado) — o efeito real (ex. criar tarefa) roda no backend
 * (`AiApprovalDecisionListener`), não é simulado aqui.
 */
export function RecommendationRow({
  recommendation,
  recordLabel,
  onOpen,
  onDismiss,
  onExecute,
}: RecommendationRowProps) {
  const confidenceLabel = formatConfidence(recommendation.confidence);
  return (
    <div
      data-recommendation-id={recommendation.itemId}
      className="flex flex-col gap-1.5 border-b border-l-[3px] border-l-accent border-border px-3 py-2 last:border-b-0 hover:bg-neutral-50 sm:flex-row sm:items-center sm:gap-2.5 sm:py-1.5"
    >
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left sm:flex-row sm:items-baseline sm:gap-2"
        >
          <span className="font-sans text-xs font-semibold text-text sm:whitespace-nowrap">
            {recommendation.title}
          </span>
          {confidenceLabel ? (
            <span className="truncate font-sans text-[11px] text-text-muted">
              <span className="font-bold text-accent" aria-hidden="true">
                ◆
              </span>{" "}
              {confidenceLabel}
            </span>
          ) : null}
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 pl-0 sm:contents">
        <span className="truncate font-sans text-[11px] text-text-soft sm:w-[100px] sm:flex-shrink-0 sm:text-right">
          {recordLabel}
        </span>
        <div className="flex flex-shrink-0 gap-1.5">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded border border-border px-2 py-1 font-sans text-[11px] font-medium text-text-soft hover:bg-neutral-100"
          >
            Ignorar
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
