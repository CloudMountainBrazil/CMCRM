import type { ReactNode } from "react";
import { Popover as RadixPopover } from "radix-ui";

export interface InfoPopoverProps {
  trigger: ReactNode;
  triggerLabel: string;
  children: ReactNode;
}

/**
 * Popover pequeno e local à página (não promovido a um pacote compartilhado: só usado aqui, no
 * popover de definição de etapa do Kanban). Cópia exata do componente do protótipo
 * (`a tela navegável de validação do Gate E/src/pages/opportunities/InfoPopover.tsx`) — sem data layer, nada a
 * trocar. `radix-ui` precisou ser adicionado como dependência direta de `apps/web`
 * (`package.json`) porque este import é direto, não via um pacote compartilhado.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): assinatura de cartão
 * (vocabulário B) para o painel — `bg-surface border border-border rounded-lg shadow-sm`.
 */
export function InfoPopover({ trigger, triggerLabel, children }: InfoPopoverProps) {
  return (
    <RadixPopover.Root>
      <RadixPopover.Trigger asChild aria-label={triggerLabel}>
        {trigger}
      </RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          sideOffset={6}
          className="z-50 flex w-64 flex-col gap-2.5 rounded-lg border border-border bg-surface p-3.5 shadow-sm outline-none"
        >
          {children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

export function InfoPopoverField({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-mono text-[11px] uppercase tracking-[0.05em] text-text-muted">
        {label}
      </span>
      <p className="font-sans text-xs text-text">{text}</p>
    </div>
  );
}
