import { useState } from "react";
import { Button, Dialog, DialogClose } from "design-system";
import type { Company, Lead, Opportunity } from "mock-data";

export interface AssociationResult {
  companyId?: string;
  opportunityId?: string;
}

export interface AssociationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lead?: Lead;
  companies: Company[];
  opportunities: Opportunity[];
  currentCompanyId?: string;
  currentOpportunityId?: string;
  onConfirm: (result: AssociationResult) => void;
}

const NEW_COMPANY = "__new__";
const NO_COMPANY = "__none__";
const NO_OPPORTUNITY = "__none__";

/*
 * Diálogo de associação (doc 05 §8.4/§9.3 "corrigir associação"). Quando o
 * lead tem `ambiguousMatches` (cenário `dados-ambiguos`), as opções de
 * empresa são radios com o percentual de confiança, fiéis a
 * `design/comunicacoes-v1.html`. Fora desse cenário — ou ao corrigir a
 * associação de uma conversa já vinculada — não há sinal de correspondência
 * real no dataset para fabricar candidatos com confiança, então a escolha
 * cai para um select simples com todas as empresas (decisão local desta
 * fase, mais honesta do que inventar percentuais).
 */
export function AssociationDialog({
  open,
  onOpenChange,
  lead,
  companies,
  opportunities,
  currentCompanyId,
  currentOpportunityId,
  onConfirm,
}: AssociationDialogProps) {
  const hasAmbiguousMatches = Boolean(lead?.ambiguousMatches?.length);
  const [companyChoice, setCompanyChoice] = useState<string>(
    currentCompanyId ?? lead?.ambiguousMatches?.[0]?.companyId ?? NO_COMPANY,
  );
  const [opportunityChoice, setOpportunityChoice] = useState<string>(currentOpportunityId ?? NO_OPPORTUNITY);

  const [dialogInstance, setDialogInstance] = useState(open);
  if (dialogInstance !== open) {
    setDialogInstance(open);
    if (open) {
      setCompanyChoice(currentCompanyId ?? lead?.ambiguousMatches?.[0]?.companyId ?? NO_COMPANY);
      setOpportunityChoice(currentOpportunityId ?? NO_OPPORTUNITY);
    }
  }

  const resolvedCompanyId = companyChoice === NEW_COMPANY || companyChoice === NO_COMPANY ? undefined : companyChoice;
  const opportunityOptions = opportunities.filter((opportunity) => opportunity.companyId === resolvedCompanyId);

  function handleConfirm() {
    onConfirm({
      companyId: resolvedCompanyId,
      opportunityId: opportunityChoice === NO_OPPORTUNITY ? undefined : opportunityChoice,
    });
    onOpenChange(false);
  }

  return (
    <Dialog
      trigger={<span />}
      open={open}
      onOpenChange={onOpenChange}
      title="Associar esta conversa"
      description={hasAmbiguousMatches ? "Encontramos mais de uma possibilidade." : "Escolha a empresa e, se houver, a oportunidade relacionada."}
    >
      <div className="flex max-h-[55vh] flex-col gap-3.5 overflow-y-auto">
        <div>
          <div className="mb-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Empresa</div>
          {hasAmbiguousMatches ? (
            <div className="flex flex-col gap-1.5">
              {lead!.ambiguousMatches!.map((match) => {
                const company = companies.find((candidate) => candidate.id === match.companyId);
                if (!company) return null;
                return (
                  <label key={match.companyId} className="flex cursor-pointer items-start gap-2 py-0.5 font-sans text-xs">
                    <input
                      type="radio"
                      name="assoc-company"
                      className="mt-0.5"
                      checked={companyChoice === match.companyId}
                      onChange={() => setCompanyChoice(match.companyId)}
                    />
                    <span>
                      <span className="block font-semibold text-text">{company.name}</span>
                      <span className="text-[11px] text-text-muted">Confiança: {Math.round(match.confidence * 100)}%</span>
                    </span>
                  </label>
                );
              })}
              <label className="flex cursor-pointer items-center gap-2 py-0.5 font-sans text-xs">
                <input
                  type="radio"
                  name="assoc-company"
                  checked={companyChoice === NEW_COMPANY}
                  onChange={() => setCompanyChoice(NEW_COMPANY)}
                />
                <span className="font-semibold text-text">Criar nova empresa</span>
              </label>
            </div>
          ) : (
            <select
              aria-label="Empresa"
              value={companyChoice}
              onChange={(event) => setCompanyChoice(event.target.value)}
              className="h-8 w-full rounded-ds border border-border bg-surface px-2.5 font-sans text-xs text-text"
            >
              <option value={NO_COMPANY}>Sem empresa</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
              <option value={NEW_COMPANY}>Criar nova empresa</option>
            </select>
          )}
        </div>

        {resolvedCompanyId ? (
          <div>
            <div className="mb-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Oportunidade</div>
            <select
              aria-label="Oportunidade"
              value={opportunityChoice}
              onChange={(event) => setOpportunityChoice(event.target.value)}
              className="h-8 w-full rounded-ds border border-border bg-surface px-2.5 font-sans text-xs text-text"
            >
              <option value={NO_OPPORTUNITY}>Sem oportunidade</option>
              {opportunityOptions.map((opportunity) => (
                <option key={opportunity.id} value={opportunity.id}>
                  {opportunity.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      <div className="mt-1 flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="secondary">Cancelar</Button>
        </DialogClose>
        <Button variant="primary" onClick={handleConfirm}>
          Associar
        </Button>
      </div>
    </Dialog>
  );
}
