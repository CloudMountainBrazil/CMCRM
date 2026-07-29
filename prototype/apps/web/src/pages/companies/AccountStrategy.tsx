import { MeterTile } from "design-system";
import type { Company, Person, Stakeholder } from "mock-data";
import { HierarchyMap } from "./HierarchyMap";

const POWER_BADGE_CLASS: Record<NonNullable<Company["purchasingPower"]>["classification"], string> = {
  alto: "bg-success-bg text-success",
  medio: "bg-warning-bg text-warning",
  baixo: "bg-inactive-bg text-inactive",
};

const POWER_LABEL: Record<NonNullable<Company["purchasingPower"]>["classification"], string> = {
  alto: "Alto",
  medio: "Médio",
  baixo: "Baixo",
};

export interface AccountStrategyProps {
  company: Company;
  stakeholders: Stakeholder[];
  people: Person[];
}

/**
 * "Painel de estratégia" (Visão geral da Empresa 360) — Share of Wallet,
 * poder de compra e hierarquia/mapa de influência (doc 07 §2.9). Só
 * renderiza cada bloco quando o dado real correspondente existe — nenhum
 * dos dois blocos é fabricado para as empresas sem esses campos (doc 08,
 * decisão 37): hoje só a Atlas Engenharia tem `shareOfWallet`/
 * `purchasingPower` (Fase 3) e stakeholders reais.
 */
export function AccountStrategy({ company, stakeholders, people }: AccountStrategyProps) {
  const hasAccountTiles = Boolean(company.shareOfWallet || company.purchasingPower);
  const hasHierarchy = stakeholders.length > 0;

  if (!hasAccountTiles && !hasHierarchy) return null;

  return (
    <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Painel de estratégia</h4>

      {hasAccountTiles ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {company.shareOfWallet ? (
            <MeterTile
              label="Share of wallet"
              valueLabel={`${company.shareOfWallet.currentPct}%`}
              pct={company.shareOfWallet.currentPct}
              caption={`${company.shareOfWallet.currentPct}% capturado de um potencial estimado de ${company.shareOfWallet.potentialPct}% da carteira do cliente.`}
            />
          ) : null}
          {company.purchasingPower ? (
            <div className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3 py-2.5">
              <div className="flex items-baseline justify-between">
                <span className="font-sans text-[10.5px] font-medium text-text-muted">Poder de compra</span>
                <span className={`inline-flex w-fit items-center rounded-full px-2.5 py-0.5 font-sans text-[11px] font-bold ${POWER_BADGE_CLASS[company.purchasingPower.classification]}`}>
                  {POWER_LABEL[company.purchasingPower.classification]}
                </span>
              </div>
              {company.purchasingPower.estimatedAnnualBudget ? (
                <span className="font-sans text-[10px] text-text-muted">
                  Orçamento anual estimado: {company.purchasingPower.estimatedAnnualBudget}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {hasHierarchy ? <HierarchyMap stakeholders={stakeholders} people={people} /> : null}
    </div>
  );
}
