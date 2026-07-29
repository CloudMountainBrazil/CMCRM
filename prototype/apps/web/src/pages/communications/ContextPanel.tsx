import { Button, SidePanel } from "design-system";
import type { Communication, Company, Lead, Opportunity } from "mock-data";
import { formatCurrencyBRL } from "./format";

const STAGE_LABELS: Record<string, string> = {
  "novo-lead": "Novo Lead",
  qualificacao: "Qualificação",
  diagnostico: "Diagnóstico",
  "proposta-enviada": "Proposta Enviada",
  negociacao: "Negociação",
  ganhas: "Ganha",
  perdidas: "Perdida",
};

export interface ContextPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  communication: Communication | null;
  company?: Company;
  opportunity?: Opportunity;
  lead?: Lead;
  onCorrectAssociation: () => void;
  onConvertLead: () => void;
  onOpenOpportunity: () => void;
}

export function ContextPanel({
  open,
  onOpenChange,
  communication,
  company,
  opportunity,
  lead,
  onCorrectAssociation,
  onConvertLead,
  onOpenOpportunity,
}: ContextPanelProps) {
  const canConvert = Boolean(lead) && lead?.status !== "qualificado" && !lead?.convertedCompanyId && Boolean(company);

  return (
    <SidePanel.Overlay open={open} onOpenChange={onOpenChange} title="Contexto da conversa" subtitle={company?.name}>
      {!communication ? null : (
        <>
          {company ? (
            <SidePanel.Section>
              <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Empresa</span>
              <SidePanel.KeyValue label="Nome" value={company.name} />
              <SidePanel.KeyValue label="Situação" value={company.relationshipStatus ?? "—"} />
              {company.potential ? <SidePanel.KeyValue label="Potencial" value={company.potential} /> : null}
              <button type="button" onClick={onCorrectAssociation} className="mt-1 text-left font-sans text-xs font-semibold text-accent">
                Corrigir associação
              </button>
            </SidePanel.Section>
          ) : (
            <SidePanel.Section>
              <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Empresa</span>
              <p className="font-sans text-xs text-text-soft">Conversa ainda não associada a uma empresa.</p>
              <button type="button" onClick={onCorrectAssociation} className="text-left font-sans text-xs font-semibold text-accent">
                Associar conversa
              </button>
            </SidePanel.Section>
          )}

          {opportunity ? (
            <SidePanel.Section>
              <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Oportunidade</span>
              <SidePanel.KeyValue label="Nome" value={opportunity.name} />
              <SidePanel.KeyValue label="Valor" value={formatCurrencyBRL(opportunity.value)} />
              <SidePanel.KeyValue label="Etapa" value={STAGE_LABELS[opportunity.stageId] ?? opportunity.stageId} />
              <button type="button" onClick={onOpenOpportunity} className="mt-1 text-left font-sans text-xs font-semibold text-accent">
                Abrir oportunidade
              </button>
            </SidePanel.Section>
          ) : null}

          {company?.executiveSummary ? (
            <SidePanel.Section>
              <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Resumo</span>
              <SidePanel.AIInsight>{company.executiveSummary}</SidePanel.AIInsight>
            </SidePanel.Section>
          ) : null}

          {company?.nextAction ? (
            <SidePanel.Section>
              <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Compromissos</span>
              <SidePanel.KeyValue label="Próxima ação" value={company.nextAction} />
            </SidePanel.Section>
          ) : null}

          {lead ? (
            <SidePanel.Section>
              <span className="font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">Lead</span>
              <SidePanel.KeyValue label="Status" value={lead.status} />
              {lead.convertedOpportunityId ? (
                <p className="font-sans text-xs text-success">Já convertido em oportunidade.</p>
              ) : canConvert ? (
                <SidePanel.Actions>
                  <Button variant="primary" onClick={onConvertLead}>
                    Converter lead
                  </Button>
                </SidePanel.Actions>
              ) : (
                <p className="font-sans text-xs text-text-muted">Associe a uma empresa para poder converter este lead.</p>
              )}
            </SidePanel.Section>
          ) : null}
        </>
      )}
    </SidePanel.Overlay>
  );
}
