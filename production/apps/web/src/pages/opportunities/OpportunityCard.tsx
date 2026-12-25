import { textoDaIA } from "../../shared/textoDaIA.js";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import { resumoDaVertical } from "../../shared/vertical.js";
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
  const vertical = resumoDaVertical(opportunity);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-[2.5rem] items-start justify-between gap-2">
        <span
          className="line-clamp-2 font-sans type-body font-semibold text-text"
          title={opportunity.name}
        >
          {opportunity.name}
        </span>
      </div>
      <span className="truncate font-sans type-aux text-text-muted" title={opportunity.companyName}>
        {opportunity.companyName}
      </span>
      {vertical ? (
        <span
          className="max-w-full self-start break-words rounded-md bg-inactive-bg px-2 py-0.5 type-caption font-semibold text-inactive"
          title={vertical}
        >
          {vertical}
        </span>
      ) : null}
      <span className="font-sans type-body font-semibold text-text">
        {formatCurrencyBRL(opportunityValueNumber(opportunity), opportunity.currency)}
      </span>
      <StatusLine opportunity={opportunity} riskLevel={riskLevel} />
      <div className="mt-1 flex items-center gap-1.5 border-t border-border pt-1.5">
        <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-mist type-badge text-accent">
          {opportunity.ownerName
            ? opportunity.ownerName
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join("")
                .toUpperCase()
            : "—"}
        </span>
        <span className="flex min-w-0 flex-col font-sans type-aux text-text-muted">
          <span>{opportunity.ownerName ?? "—"}</span>
          {opportunity.presalesUserName &&
          opportunity.presalesUserName !== opportunity.ownerName ? (
            <span>Pré-vendas: {opportunity.presalesUserName}</span>
          ) : null}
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
      <span className="font-sans text-xs font-medium text-success">
        ✓ {opportunity.outcomeReason ?? "Fechada"}
      </span>
    );
  }
  if (opportunity.status === "perdida") {
    return (
      <span className="font-sans text-xs font-medium text-danger">
        ✕ {opportunity.outcomeReason ?? "Perdida"}
      </span>
    );
  }
  if (riskLevel === "alto" || riskLevel === "atencao") {
    return (
      <span
        className={`font-sans text-xs font-medium ${riskLevel === "alto" ? "text-danger" : "text-warning"}`}
      >
        ⚠{" "}
        {textoDaIA(
          opportunity.risks?.join(" · ") ||
            (riskLevel === "alto" ? "Risco alto" : "Negócio pede atenção"),
        )}
      </span>
    );
  }
  return (
    <span className="font-sans type-aux text-text-muted">
      {opportunity.nextAction ?? "Sem próxima ação registrada"}
    </span>
  );
}
