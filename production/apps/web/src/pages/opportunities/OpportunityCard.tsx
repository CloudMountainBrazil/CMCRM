import type { OpportunityListItemDto } from "../../api/opportunities.js";
import { formatCurrencyBRL, opportunityValueNumber, type OpportunityRiskLevel } from "./format.js";

export interface OpportunityCardContentProps {
  opportunity: OpportunityListItemDto;
  riskLevel: OpportunityRiskLevel;
}

/**
 * Conteúdo do cartão do Kanban — mesmo layout do protótipo (`oportunidades-v1.html`
 * `.kb-card`), agora lendo `companyName`/`ownerName`/`presalesUserName` já
 * denormalizados no DTO real em vez de cruzar com listas separadas de empresas/usuários/
 * equipes. O protótipo tinha um conceito de "equipe" (Team) que não existe no contrato
 * real desta fase — o rodapé mostra o responsável e, quando houver, o pré-vendas
 * associado, em vez de nome de equipe.
 */
export function OpportunityCardContent({ opportunity, riskLevel }: OpportunityCardContentProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start justify-between gap-2">
        <span className="font-sans text-xs font-semibold text-text">{opportunity.name}</span>
      </div>
      <span className="font-sans text-[11px] text-text-muted">{opportunity.companyName}</span>
      <span className="font-sans text-xs font-semibold text-text">
        {formatCurrencyBRL(opportunityValueNumber(opportunity))}
      </span>
      <StatusLine opportunity={opportunity} riskLevel={riskLevel} />
      <div className="mt-1 flex items-center gap-1.5 border-t border-border pt-1.5">
        <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-mist text-[9px] font-bold text-accent">
          {opportunity.ownerName
            ? opportunity.ownerName
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join("")
                .toUpperCase()
            : "—"}
        </span>
        <span className="font-sans text-[10.5px] text-text-muted">
          {opportunity.presalesUserName ?? opportunity.ownerName ?? "—"}
        </span>
      </div>
    </div>
  );
}

function StatusLine({
  opportunity,
  riskLevel,
}: {
  opportunity: OpportunityListItemDto;
  riskLevel: OpportunityRiskLevel;
}) {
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
      <span
        className={`font-sans text-[11px] font-medium ${riskLevel === "alto" ? "text-danger" : "text-warning"}`}
      >
        ⚠ {opportunity.risks?.join(" · ") ?? "Risco identificado"}
      </span>
    );
  }
  return (
    <span className="font-sans text-[11px] text-text-muted">
      {opportunity.nextAction ?? "Sem próxima ação registrada"}
    </span>
  );
}
