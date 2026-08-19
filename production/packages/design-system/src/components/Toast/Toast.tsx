import type { ReactNode } from "react";
import { Toast as RadixToast } from "radix-ui";
import { cx } from "../../utils/cx";

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  return (
    <RadixToast.Provider swipeDirection="right">
      {children}
      <RadixToast.Viewport className="fixed bottom-6 right-6 z-50 flex w-96 max-w-full flex-col gap-2.5 outline-none" />
    </RadixToast.Provider>
  );
}

export interface ToastProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: string;
  className?: string;
}

export function Toast({ open, onOpenChange, message, className }: ToastProps) {
  return (
    <RadixToast.Root
      open={open}
      onOpenChange={onOpenChange}
      className={cx(
        "inline-flex items-center gap-2.5 rounded-ds bg-ink px-4 py-2.5 font-sans text-xs font-medium text-surface shadow-ds-card",
        className,
      )}
    >
      <span className="h-2 w-2 flex-shrink-0 rounded-full bg-success" aria-hidden="true" />
      <RadixToast.Description>{message}</RadixToast.Description>
    </RadixToast.Root>
  );
}
