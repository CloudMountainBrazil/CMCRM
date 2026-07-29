import type { ReactNode } from "react";
import { cx } from "../../utils/cx";

/*
 * Estrutura visual do SidePanel (design-system-v1.html .panel-preview). Nesta
 * fase é apenas a primitiva de apresentação — o acionamento por linha de
 * tabela (comportamento de abrir/fechar) é construído na Fase 2 junto com o
 * DataTable, conforme decisão estrutural 7 / Fase 2 do doc 08.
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
  return <div className="flex flex-col gap-1.5 border-b border-border px-4 py-3 last:border-b-0">{children}</div>;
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

export const SidePanel = Object.assign(SidePanelRoot, {
  Header: SidePanelHeader,
  Section: SidePanelSection,
  KeyValue: SidePanelKeyValue,
  AIInsight: SidePanelAIInsight,
  Actions: SidePanelActions,
});
