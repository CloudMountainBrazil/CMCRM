import { Button, SidePanel } from "design-system";
import type { Company, EconomicGroup, Opportunity, User } from "mock-data";
import { formatCurrencyBRL } from "../today/format";
import { formatLastInteraction, openOpportunitiesFor } from "./format";

export interface CompanySidePanelProps {
  company: Company | null;
  economicGroups: EconomicGroup[];
  opportunities: Opportunity[];
  users: User[];
  onOpenChange: (open: boolean) => void;
  onCreateTask: (company: Company) => void;
  onOpen360: (company: Company) => void;
  onOpenOpportunity: (opportunityId: string) => void;
}

/**
 * Painel lateral acionável por linha (`empresas-v1.html` `.side-panel`) —
 * mesma primitiva `SidePanel.Overlay` já usada em Comunicações (Fase 7),
 * decisão estrutural 7 do doc 08.
 */
export function CompanySidePanel({
  company,
  economicGroups,
  opportunities,
  users,
  onOpenChange,
  onCreateTask,
  onOpen360,
  onOpenOpportunity,
}: CompanySidePanelProps) {
  const groupName = economicGroups.find((group) => group.id === company?.economicGroupId)?.name;
  const owner = users.find((user) => user.id === company?.ownerUserId);
  const companyOpportunities = company ? openOpportunitiesFor(company.id, opportunities) : [];

  return (
    <SidePanel.Overlay
      open={company !== null}
      onOpenChange={onOpenChange}
      title={company?.name ?? ""}
      subtitle={company ? `${company.relationshipStatus} · ${company.segment ?? company.sector}` : undefined}
    >
      {company ? (
        <>
          <SidePanel.Section>
            <SidePanel.KeyValue label="Responsável" value={owner?.name ?? "—"} />
            <SidePanel.KeyValue label="Grupo" value={groupName ?? "—"} />
            <SidePanel.KeyValue label="Última interação" value={formatLastInteraction(company.lastInteractionAt)} />
            <SidePanel.KeyValue label="Próxima ação" value={company.nextAction ?? "—"} />
          </SidePanel.Section>
          <SidePanel.Section>
            <SidePanel.AIInsight>
              {company.executiveSummary ?? "Sem resumo executivo registrado para esta conta ainda."}
            </SidePanel.AIInsight>
          </SidePanel.Section>
          <SidePanel.Section>
            <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Oportunidades
            </span>
            {companyOpportunities.length === 0 ? (
              <span className="font-sans text-xs text-text-muted">Nenhuma oportunidade aberta.</span>
            ) : (
              companyOpportunities.map((opportunity) => (
                <button
                  key={opportunity.id}
                  type="button"
                  className="flex items-center justify-between gap-2 rounded py-0.5 text-left hover:text-accent"
                  onClick={() => onOpenOpportunity(opportunity.id)}
                >
                  <span className="font-sans text-xs font-semibold text-text">{opportunity.name}</span>
                  <span className="font-sans text-[11px] text-text-muted">{formatCurrencyBRL(opportunity.value)}</span>
                </button>
              ))
            )}
          </SidePanel.Section>
          <SidePanel.Actions>
            <Button variant="secondary" onClick={() => onCreateTask(company)}>
              Criar tarefa
            </Button>
            <Button variant="primary" onClick={() => onOpen360(company)}>
              Abrir 360
            </Button>
          </SidePanel.Actions>
        </>
      ) : null}
    </SidePanel.Overlay>
  );
}

