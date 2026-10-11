import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import type { OpportunityListItemDto } from "../../api/opportunities.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  formatCloseDate,
  formatCurrencyBRL,
  opportunityValueNumber,
  type BadgeVariant,
  type OpportunityRiskLevel,
} from "./format.js";

type ButtonVariant = "primary" | "secondary" | "ghost";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center rounded-full px-2.5 font-sans text-[11px] font-semibold ${badgeToneClasses[variant]}`}
    >
      {children}
    </span>
  );
}

/** Seção local — mesma anatomia do `SidePanel.Section` do pacote compartilhado, sem o import. */
function SidePanelSection({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-b border-border px-4 py-3 last:border-b-0">
      {children}
    </div>
  );
}

/** Par rótulo/valor local — mesma anatomia do `SidePanel.KeyValue` do pacote compartilhado, sem o import. */
function SidePanelKeyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between font-sans text-xs">
      <span className="text-text-muted">{label}</span>
      <span className="font-medium text-text">{value}</span>
    </div>
  );
}

/** Rodapé de ações local — mesma anatomia do `SidePanel.Actions` do pacote compartilhado, sem o import. */
function SidePanelActions({ children }: { children: ReactNode }) {
  return <div className="flex gap-2 px-4 py-3">{children}</div>;
}

/** Sobreposição local — mesma anatomia do `SidePanel.Overlay` do pacote compartilhado, sem o import. */
function SidePanelOverlay({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/25" />
        <div className="pointer-events-none fixed inset-0 z-50 flex justify-end">
          <RadixDialog.Content className="pointer-events-auto flex h-full w-full max-w-[360px] flex-col overflow-hidden bg-surface shadow-2xl outline-none">
            <div className="flex flex-col gap-0.5 border-b border-border px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <RadixDialog.Title className="font-sans text-[13px] font-semibold text-text">
                  {title}
                </RadixDialog.Title>
                <RadixDialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Fechar painel"
                    className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-text-muted hover:bg-mist hover:text-text"
                  >
                    <CloseIcon />
                  </button>
                </RadixDialog.Close>
              </div>
              {subtitle ? (
                <RadixDialog.Description className="font-sans text-xs text-text-soft">
                  {subtitle}
                </RadixDialog.Description>
              ) : null}
            </div>
            <div className="flex flex-1 flex-col overflow-y-auto">{children}</div>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path
        d="M1 1L11 11M11 1L1 11"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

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
    <SidePanelOverlay
      open={opportunity !== null}
      onOpenChange={onOpenChange}
      title={opportunity?.name ?? ""}
      subtitle={opportunity ? `${opportunity.companyName} · ${opportunity.stageName}` : undefined}
    >
      {opportunity ? (
        <>
          <SidePanelSection>
            <SidePanelKeyValue label="Empresa" value={opportunity.companyName} />
            <SidePanelKeyValue label="Responsável" value={opportunity.ownerName ?? "—"} />
            {opportunity.presalesUserName ? (
              <SidePanelKeyValue label="Pré-vendas" value={opportunity.presalesUserName} />
            ) : null}
            <SidePanelKeyValue
              label="Valor"
              value={formatCurrencyBRL(opportunityValueNumber(opportunity))}
            />
            <SidePanelKeyValue
              label={isClosed ? "Encerramento" : "Previsão de fechamento"}
              value={
                isClosed
                  ? (opportunity.outcomeReason ?? "—")
                  : formatCloseDate(opportunity.expectedCloseDate)
              }
            />
            {!isClosed ? (
              <SidePanelKeyValue label="Próxima ação" value={opportunity.nextAction ?? "—"} />
            ) : null}
          </SidePanelSection>

          <SidePanelSection>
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
          </SidePanelSection>

          <SidePanelActions>
            <Button variant="primary" onClick={() => onOpen360(opportunity.id)}>
              Abrir 360
            </Button>
          </SidePanelActions>
        </>
      ) : null}
    </SidePanelOverlay>
  );
}
