import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já usada em `pages/today/ui.tsx` e
 * `pages/tasks/ui.tsx`. Minha Conta é tela própria (fora do menu lateral, item do menu do
 * usuário) e só precisa de três peças: `Button`/`SectionCard` (porta de `today/ui.tsx`) e
 * `Input` (porta de `tasks/ui.tsx`) — os dois campos de texto da tela (telefone e cargo)
 * vinham do `Input` do pacote (altura 32px e raio 6px) e são o motivo desta migração.
 */

export const PAGE_FRAME = "flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8";

export type ButtonVariant = "primary" | "secondary";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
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

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de formulário — vocabulário E (`h-[38px] rounded-lg border border-border-strong`). */
export function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={`h-[38px] rounded-lg border bg-surface px-2.5 font-sans text-sm text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

/** Nível de cabeçalho do `SectionCard` — alias para não repetir a union. */
type NumericLevel = 2 | 3 | 4;

export interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  headingLevel?: NumericLevel;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

/** Cartão local — mesma anatomia do `SectionCard` do pacote compartilhado, sem o import. */
export function SectionCard({
  title,
  description,
  actions,
  footer,
  headingLevel = 2,
  children,
  className = "",
  bodyClassName = "",
}: SectionCardProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const hasHead = Boolean(title || description || actions);
  return (
    <section
      className={`flex flex-col rounded-lg border border-border bg-surface shadow-sm ${className}`}
    >
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 pb-0">
          <div className="min-w-0">
            {title ? (
              <Heading className="font-sans text-[13px] font-semibold text-text">{title}</Heading>
            ) : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans text-[12px] text-text-soft">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName}`}>{children}</div>
      {footer ? <div className="border-t border-border px-4 py-2.5">{footer}</div> : null}
    </section>
  );
}
