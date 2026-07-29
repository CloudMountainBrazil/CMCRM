import { useState } from "react";
import { Badge, Button, Dialog, Field, Input, SidePanel } from "design-system";
import type { Opportunity, Stage, Team, User } from "mock-data";
import { formatCurrencyBRL } from "../today/format";
import { OPPORTUNITY_RISK_BADGE_VARIANT, OPPORTUNITY_RISK_LABEL, formatCloseDate, type OpportunityRiskLevel } from "./format";

export interface OpportunitySidePanelProps {
  opportunity: Opportunity | null;
  companyName: string;
  stage: Stage | undefined;
  owner: User | undefined;
  team: Team | undefined;
  riskLevel: OpportunityRiskLevel;
  onOpenChange: (open: boolean) => void;
  onEditNextAction: (opportunityId: string, nextAction: string) => void;
  onOpen360: (opportunityId: string) => void;
}

/**
 * Painel lateral acionável por linha/cartão (`oportunidades-v1.html`, mesma
 * primitiva `SidePanel.Overlay` de Empresas/Comunicações).
 *
 * "Editar próxima ação" e "abrir proposta" (doc 05 §9.5) usam `Dialog`s
 * pequenos totalmente controlados (`trigger={<span />}`, botão real fora do
 * `Dialog`) — mesmo padrão de `AssociationDialog`/`ConvertLeadDialog`
 * (Fase 7). "Abrir proposta" mostra o resumo real (`latestProposalSummary`,
 * só preenchido na Expansão Data Center) ou uma mensagem honesta de
 * ausência, em vez de navegar para `/app/proposals` (ainda `StubPage`, Fase
 * 13) — decisão nova da Fase 9: só a Expansão Data Center tem dado de
 * proposta no protótipo, e mandar as outras 11 oportunidades para um stub
 * vazio não agregaria nada sobre mostrar isso aqui mesmo.
 */
export function OpportunitySidePanel({
  opportunity,
  companyName,
  stage,
  owner,
  team,
  riskLevel,
  onOpenChange,
  onEditNextAction,
  onOpen360,
}: OpportunitySidePanelProps) {
  const [editOpen, setEditOpen] = useState(false);
  const [draftNextAction, setDraftNextAction] = useState("");
  const [proposalOpen, setProposalOpen] = useState(false);

  function openEditDialog() {
    setDraftNextAction(opportunity?.nextAction ?? "");
    setEditOpen(true);
  }

  function saveNextAction() {
    if (!opportunity) return;
    onEditNextAction(opportunity.id, draftNextAction.trim());
    setEditOpen(false);
  }

  const isClosed = opportunity ? opportunity.status !== "aberta" : false;

  return (
    <SidePanel.Overlay
      open={opportunity !== null}
      onOpenChange={onOpenChange}
      title={opportunity?.name ?? ""}
      subtitle={opportunity ? `${companyName} · ${stage?.name ?? "—"}` : undefined}
    >
      {opportunity ? (
        <>
          <SidePanel.Section>
            <SidePanel.KeyValue label="Empresa" value={companyName} />
            <SidePanel.KeyValue label="Responsável" value={owner?.name ?? "—"} />
            <SidePanel.KeyValue label="Equipe" value={team?.name ?? "—"} />
            <SidePanel.KeyValue label="Valor" value={formatCurrencyBRL(opportunity.value)} />
            <SidePanel.KeyValue
              label={isClosed ? "Encerramento" : "Previsão de fechamento"}
              value={isClosed ? (opportunity.outcomeReason ?? "—") : formatCloseDate(opportunity.expectedCloseDate)}
            />
            {!isClosed ? <SidePanel.KeyValue label="Próxima ação" value={opportunity.nextAction ?? "—"} /> : null}
          </SidePanel.Section>

          <SidePanel.Section>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Riscos</span>
              <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[riskLevel]}>{OPPORTUNITY_RISK_LABEL[riskLevel]}</Badge>
            </div>
            {opportunity.risks && opportunity.risks.length > 0 ? (
              opportunity.risks.map((risk, index) => (
                <div key={index} className="flex items-start gap-1.5 font-sans text-xs text-warning">
                  <span aria-hidden="true">⚠</span>
                  <span>{risk}</span>
                </div>
              ))
            ) : (
              <span className="font-sans text-xs text-text-muted">Nenhum risco registrado.</span>
            )}
          </SidePanel.Section>

          <SidePanel.Actions>
            {!isClosed ? (
              <Button variant="secondary" onClick={openEditDialog}>
                Editar próxima ação
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setProposalOpen(true)}>
              Abrir proposta
            </Button>
            <Button variant="primary" onClick={() => onOpen360(opportunity.id)}>
              Abrir 360
            </Button>
          </SidePanel.Actions>

          <Dialog
            trigger={<span />}
            open={editOpen}
            onOpenChange={setEditOpen}
            title="Editar próxima ação"
            description={`${opportunity.name} · ${companyName}`}
          >
            <Field label="Próxima ação" htmlFor="opp-next-action">
              <Input
                id="opp-next-action"
                value={draftNextAction}
                onChange={(event) => setDraftNextAction(event.target.value)}
                placeholder="Descreva a próxima ação"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditOpen(false)}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={saveNextAction}>
                Salvar
              </Button>
            </div>
          </Dialog>

          <Dialog
            trigger={<span />}
            open={proposalOpen}
            onOpenChange={setProposalOpen}
            title="Proposta"
            description={`${opportunity.name} · ${companyName}`}
          >
            {opportunity.latestProposalSummary ? (
              <p className="font-sans text-xs text-text">{opportunity.latestProposalSummary}</p>
            ) : (
              <p className="font-sans text-xs text-text-muted">Nenhuma proposta enviada para esta oportunidade ainda.</p>
            )}
            <div className="flex justify-end">
              <Button variant="secondary" onClick={() => setProposalOpen(false)}>
                Fechar
              </Button>
            </div>
          </Dialog>
        </>
      ) : null}
    </SidePanel.Overlay>
  );
}
