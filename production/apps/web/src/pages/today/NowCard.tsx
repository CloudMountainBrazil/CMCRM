import { Button } from "design-system";
import { formatMeetingTime } from "./format.js";

export interface NowCardProps {
  time: string;
  title: string;
  subtitle: string;
  onOpenBriefing: () => void;
  onViewOpportunity?: () => void;
}

/**
 * "Agora" — próxima reunião de hoje (doc 12 §3 Fase 2, portado de
 * `prototype/apps/web/src/pages/today/NowCard.tsx` sem alteração visual). Empilha em telas
 * estreitas (`flex-col` até `sm`, depois `flex-row`) — mesmo cuidado de overflow do protótipo.
 */
export function NowCard({
  time,
  title,
  subtitle,
  onOpenBriefing,
  onViewOpportunity,
}: NowCardProps) {
  return (
    <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3 sm:flex-row sm:items-center">
      <div className="flex items-center gap-3 min-w-0">
        <span className="w-12 flex-shrink-0 font-sans text-[15px] font-bold tabular-nums text-accent">
          {formatMeetingTime(time)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-sans text-[13px] font-semibold text-text">{title}</div>
          <div className="truncate font-sans text-xs text-text-soft">{subtitle}</div>
        </div>
      </div>
      <div className="flex flex-wrap flex-shrink-0 gap-2 sm:justify-end">
        {onViewOpportunity ? (
          <Button variant="secondary" onClick={onViewOpportunity}>
            Ver oportunidade
          </Button>
        ) : null}
        <Button variant="primary" onClick={onOpenBriefing}>
          Abrir briefing
        </Button>
      </div>
    </div>
  );
}
