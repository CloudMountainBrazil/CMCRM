import { Badge, Button, SidePanel } from "design-system";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  formatCloseDate,
  formatCurrencyBRL,
  opportunityValueNumber,
  type OpportunityRiskLevel,
} from "./format.js";

export interface OpportunitySidePanelProps {
  opportunity: OpportunityListItemDto | null;
  riskLevel: OpportunityRiskLevel;
  onOpenChange: (open: boolean) => void;
  onOpen360: (opportunityId: string) => void;
}

/**
 * Painel lateral acionável por linha/cartão — mesma primitiva `SidePanel.Overlay` do
 * protótipo. "Editar próxima ação" e "abrir proposta" do protótipo saíram daqui: edição
 * de campos vira o fluxo real "Abrir 360" (`OpportunityDetailPage`, que já tem os dados
 * reais e pode ganhar edição inline no futuro) e "proposta" depende do módulo
 * `proposals`, que só existe na Fase 8 (doc 10 §2 item 9) — mostrar um botão que abre um
 * módulo inexistente seria fabricar uma ação, então este painel real fica só como
 * resumo + atalho para o 360, sem inventar uma ação que a Fase 3 não construiu.
 */
export function OpportunitySidePanel({
  opportunity,
  riskLevel,
  onOpenChange,
  onOpen360,
}: OpportunitySidePanelProps) {
  const isClosed = opportunity ? opportunity.status !== "aberta" : false;

  return (
    <SidePanel.Overlay
      open={opportunity !== null}
      onOpenChange={onOpenChange}
      title={opportunity?.name ?? ""}
      subtitle={opportunity ? `${opportunity.companyName} · ${opportunity.stageName}` : undefined}
    >
      {opportunity ? (
        <>
          <SidePanel.Section>
            <SidePanel.KeyValue label="Empresa" value={opportunity.companyName} />
            <SidePanel.KeyValue label="Responsável" value={opportunity.ownerName ?? "—"} />
            {opportunity.presalesUserName ? (
              <SidePanel.KeyValue label="Pré-vendas" value={opportunity.presalesUserName} />
            ) : null}
            <SidePanel.KeyValue
              label="Valor"
              value={formatCurrencyBRL(opportunityValueNumber(opportunity))}
            />
            <SidePanel.KeyValue
              label={isClosed ? "Encerramento" : "Previsão de fechamento"}
              value={
                isClosed
                  ? (opportunity.outcomeReason ?? "—")
                  : formatCloseDate(opportunity.expectedCloseDate)
              }
            />
            {!isClosed ? (
              <SidePanel.KeyValue label="Próxima ação" value={opportunity.nextAction ?? "—"} />
            ) : null}
          </SidePanel.Section>

          <SidePanel.Section>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Riscos
              </span>
              <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[riskLevel]}>
                {OPPORTUNITY_RISK_LABEL[riskLevel]}
              </Badge>
            </div>
            {opportunity.risks && opportunity.risks.length > 0 ? (
              opportunity.risks.map((risk, index) => (
                <div
                  key={index}
                  className="flex items-start gap-1.5 font-sans text-xs text-warning"
                >
                  <span aria-hidden="true">⚠</span>
                  <span>{risk}</span>
                </div>
              ))
            ) : (
              <span className="font-sans text-xs text-text-muted">Nenhum risco registrado.</span>
            )}
          </SidePanel.Section>

          <SidePanel.Actions>
            <Button variant="primary" onClick={() => onOpen360(opportunity.id)}>
              Abrir 360
            </Button>
          </SidePanel.Actions>
        </>
      ) : null}
    </SidePanel.Overlay>
  );
}
