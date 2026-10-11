import type { ButtonHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { Dialog as RadixDialog, Slot } from "radix-ui";
import { X } from "lucide-react";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já usada em `pages/setup/ui.tsx` e
 * `pages/admin/ui.tsx`. Aqui entram só as peças que a casca consome (botão, campo, estado
 * vazio, pilha de carregamento, texto multi-linha e modal) — porta direta de Button.tsx/
 * Field.tsx/EmptyState.tsx/Skeleton.tsx/Textarea.tsx/Dialog.tsx do pacote.
 */

export type ButtonVariant = "primary" | "secondary" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /**
   * Empresta a aparência do botão ao filho em vez de renderizar um `<button>` (doc 19 Fase 7,
   * mesmo motivo do `Button` do pacote: um destino de navegação com cara de botão dentro de um
   * `<Link>` são DOIS controles na árvore, e o alvo de toque que o axe mede é o do `<a>`).
   */
  asChild?: boolean;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botão — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
export function Button({
  variant = "primary",
  className = "",
  type = "button",
  asChild = false,
  ...props
}: ButtonProps) {
  const Componente = asChild ? Slot.Root : "button";
  return (
    <Componente
      type={asChild ? undefined : type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

export interface FieldProps {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  className?: string;
  children: ReactNode;
}

/** Rótulo de campo — mesma anatomia do `Field` do pacote compartilhado, sem o import. */
export function Field({ label, htmlFor, help, error, className = "", children }: FieldProps) {
  return (
    <div className={`flex max-w-80 flex-col gap-1.5 ${className}`}>
      <label htmlFor={htmlFor} className="font-sans text-xs font-medium text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans text-xs ${error ? "text-danger" : "text-text-muted"}`}>
          {help}
        </span>
      ) : null}
    </div>
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/** Bloco local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
export function EmptyState({ title, description, action, className = "" }: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7 ${className}`}
    >
      <h4 className="font-sans text-[13px] font-semibold text-text">{title}</h4>
      <p className="max-w-[46ch] font-sans text-[13px] text-text-soft">{description}</p>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}

/** Esqueleto local — mesma anatomia do `SkeletonStack` do pacote compartilhado, sem o import. */
export function SkeletonStack({
  widths = ["70%", "45%", "85%"],
  className = "",
}: {
  widths?: string[];
  className?: string;
}) {
  return (
    <div
      className={`flex max-w-[420px] flex-col gap-2.5 ${className}`}
      aria-live="polite"
      aria-busy="true"
    >
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

/** Campo de texto multi-linha local — mesma anatomia do `Textarea` do pacote compartilhado, sem o import. */
export function Textarea({ error, className = "", rows = 3, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      className={`rounded-lg border bg-surface px-2.5 py-2 font-sans text-sm text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
  );
}

export interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Modal — vocabulário C, a única exceção ao raio de 8px (`rounded-xl shadow-2xl`). */
export function Dialog({ trigger, title, description, children, open, onOpenChange }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-sm font-semibold text-text">
                {title}
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans text-xs text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            {children}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
