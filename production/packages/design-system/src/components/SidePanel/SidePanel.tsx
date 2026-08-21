import type { ReactNode } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { cx } from "../../utils/cx";

/*
 * Estrutura visual do SidePanel (design-system-v1.html .panel-preview). A
 * primitiva de apresentação (`SidePanelRoot`) foi construída na Fase 1; o
 * acionamento por linha de tabela (`SidePanel.Overlay`, sobreposição fixa com
 * scrim — ver empresas-v1.html `.side-panel`/`.overlay-scrim`) foi construído
 * na Fase 2 junto com o DataTable, conforme decisão estrutural 7 do doc 08.
 */

export interface SidePanelProps {
  children: ReactNode;
  className?: string;
}

function SidePanelRoot({ children, className }: SidePanelProps) {
  return (
    <div
      className={cx(
        "flex max-w-[340px] flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-ds-panel",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface SidePanelHeaderProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}

function SidePanelHeader({ title, subtitle, action }: SidePanelHeaderProps) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border px-4 py-3.5">
      <div className="flex items-center justify-between">
        <span className="font-sans text-[13px] font-semibold text-text">{title}</span>
        {action}
      </div>
      {subtitle ? <span className="font-sans text-xs text-text-soft">{subtitle}</span> : null}
    </div>
  );
}

function SidePanelSection({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-b border-border px-4 py-3 last:border-b-0">
      {children}
    </div>
  );
}

function SidePanelKeyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between font-sans text-xs">
      <span className="text-text-muted">{label}</span>
      <span className="font-medium text-text">{value}</span>
    </div>
  );
}

function SidePanelAIInsight({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-md bg-mist px-3 py-2.5 font-sans text-xs text-text">
      <span className="font-bold text-accent" aria-hidden="true">
        ◆
      </span>
      <span>{children}</span>
    </div>
  );
}

function SidePanelActions({ children }: { children: ReactNode }) {
  return <div className="flex gap-2 px-4 py-3">{children}</div>;
}

export interface SidePanelOverlayProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
}

function SidePanelOverlay({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
  className,
}: SidePanelOverlayProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/25" />
        {/*
         * Wrapper flex `justify-end`, não `right-0 top-0` no `Content` —
         * mesmo achado/correção de `Dialog.tsx` (Fase 7, doc 08).
         * `pointer-events-none` no wrapper + `pointer-events-auto` só no
         * `Content`: sem isso, a área transparente à esquerda do painel
         * (resto da tela) intercepta cliques destinados a qualquer coisa
         * atrás dela, inclusive o próprio botão que abre/fecha este painel.
         */}
        <div className="pointer-events-none fixed inset-0 z-50 flex justify-end">
          <RadixDialog.Content
            className={cx(
              "pointer-events-auto flex h-full w-full max-w-[360px] flex-col overflow-hidden",
              "bg-surface shadow-ds-panel outline-none",
              className,
            )}
          >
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

export const SidePanel = Object.assign(SidePanelRoot, {
  Header: SidePanelHeader,
  Section: SidePanelSection,
  KeyValue: SidePanelKeyValue,
  AIInsight: SidePanelAIInsight,
  Actions: SidePanelActions,
  Overlay: SidePanelOverlay,
});
