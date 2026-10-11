import type { ButtonHTMLAttributes, ReactNode } from "react";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em `pages/products/ui.tsx` e
 * `pages/pipeline/ui.tsx` (Fase 3). Aqui entra so o que `ApprovalsPage.tsx` consome: selo,
 * botao (com a variante `danger` que esta tela usa para "Rejeitar") e os dois blocos de
 * carregamento/vazio.
 */

export type BadgeVariant = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/** Selo — mesma anatomia (ponto + rotulo) do `Badge` do pacote compartilhado, sem o import. */
export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

export type ButtonVariant = "primary" | "secondary" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botao — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
}

/** Estado vazio — porta de `EmptyState.tsx`, sem `action` (esta tela nunca passou uma). */
export function EmptyState({ title, description }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border bg-neutral-50 px-6 py-7">
      <h4 className="font-sans text-sm font-semibold text-text">{title}</h4>
      <p className="max-w-[46ch] font-sans text-sm text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). */
export function SkeletonStack() {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {["30%", "70%", "50%"].map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}
