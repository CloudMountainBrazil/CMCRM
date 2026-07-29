import type { ReactNode } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { cx } from "../../utils/cx";

export interface DialogProps {
  trigger: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

export function Dialog({ trigger, title, description, children, open, onOpenChange, className }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <RadixDialog.Content
          className={cx(
            "fixed left-1/2 top-1/2 z-50 flex w-full max-w-[380px] -translate-x-1/2 -translate-y-1/2 flex-col gap-3.5",
            "rounded-lg border border-border bg-surface p-5 shadow-ds-card outline-none",
            className,
          )}
        >
          <RadixDialog.Title className="font-sans text-sm font-semibold text-text">{title}</RadixDialog.Title>
          {description ? (
            <RadixDialog.Description className="font-sans text-xs text-text-soft">
              {description}
            </RadixDialog.Description>
          ) : null}
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export const DialogClose = RadixDialog.Close;
