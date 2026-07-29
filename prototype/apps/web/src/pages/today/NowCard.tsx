import { Button } from "design-system";
import { formatMeetingTime } from "./format";

export interface NowCardProps {
  time: string;
  title: string;
  subtitle: string;
  onOpenBriefing: () => void;
  onViewOpportunity?: () => void;
}

/*
 * "Agora" — próxima reunião de hoje com briefing (doc 05 §9.2 "abrir
 * reunião"). Empilha em telas estreitas (`flex-col` até `sm`, depois
 * `flex-row`): a versão original em uma linha só cortava os botões em
 * 390px — o teste de overflow horizontal (nível de documento) não pega
 * esse tipo de clipping interno; achado real da validação visual desta
 * fase (screenshot em 390×844).
 */
export function NowCard({ time, title, subtitle, onOpenBriefing, onViewOpportunity }: NowCardProps) {
  return (
    <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3 sm:flex-row sm:items-center">
      <div className="flex items-center gap-3 min-w-0">
        <span className="w-12 flex-shrink-0 font-sans text-[15px] font-bold tabular-nums text-accent">{formatMeetingTime(time)}</span>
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
