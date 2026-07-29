import type { Opportunity, Team, User } from "mock-data";
import { formatCurrencyBRL } from "../today/format";
import type { OpportunityRiskLevel } from "./format";

export interface OpportunityCardContentProps {
  opportunity: Opportunity;
  companyName: string;
  owner: User | undefined;
  team: Team | undefined;
  riskLevel: OpportunityRiskLevel;
}

/**
 * Conteúdo do cartão do Kanban (`oportunidades-v1.html` `.kb-card`: co-name,
 * co-value, co-next/co-risk/co-won/co-lost, co-foot). Rodapé usa
 * avatar+equipe do dono real (não um contador fabricado de "dias na
 * etapa" como o wireframe — o protótipo não modela `stageEnteredAt`;
 * decisão local, doc 08 Fase 9).
 */
export function OpportunityCardContent({ opportunity, companyName, owner, team, riskLevel }: OpportunityCardContentProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <span className="font-sans text-xs font-semibold text-text">{opportunity.name}</span>
      </div>
      <span className="font-sans text-[11px] text-text-muted">{companyName}</span>
      <span className="font-sans text-xs font-semibold text-text">{formatCurrencyBRL(opportunity.value)}</span>
      <StatusLine opportunity={opportunity} riskLevel={riskLevel} />
      <div className="mt-1 flex items-center gap-1.5 border-t border-border pt-1.5">
        <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-mist text-[9px] font-bold text-accent">
          {owner?.avatarInitials ?? "—"}
        </span>
        <span className="font-sans text-[10.5px] text-text-muted">{team?.name ?? owner?.name ?? "—"}</span>
      </div>
    </div>
  );
}

function StatusLine({ opportunity, riskLevel }: { opportunity: Opportunity; riskLevel: OpportunityRiskLevel }) {
  if (opportunity.status === "ganha") {
    return (
      <span className="font-sans text-[11px] font-medium text-success">
        ✓ {opportunity.outcomeReason ?? "Fechada"}
      </span>
    );
  }
  if (opportunity.status === "perdida") {
    return (
      <span className="font-sans text-[11px] font-medium text-danger">
        ✕ {opportunity.outcomeReason ?? "Perdida"}
      </span>
    );
  }
  if (riskLevel === "alto" || riskLevel === "atencao") {
    return (
      <span className={`font-sans text-[11px] font-medium ${riskLevel === "alto" ? "text-danger" : "text-warning"}`}>
        ⚠ {opportunity.risks?.join(" · ") ?? "Risco identificado"}
      </span>
    );
  }
  return <span className="font-sans text-[11px] text-text-muted">{opportunity.nextAction ?? "Sem próxima ação registrada"}</span>;
}
