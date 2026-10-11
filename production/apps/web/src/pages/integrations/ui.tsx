import type { ButtonHTMLAttributes, ChangeEvent, InputHTMLAttributes, ReactNode } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline, sem
 * o pacote `design-system` — mesma técnica já usada em pages/admin/ui.tsx e pages/products/ui.tsx.
 * Aqui entram só os blocos que os cartões de conexão e o catálogo de "Outras integrações"
 * consomem (selo, botão, campo, cartão de seção, pilha de carregamento e diálogo) — porta direta
 * de Badge.tsx/Button.tsx/Field.tsx/Input.tsx/SectionCard.tsx/Skeleton.tsx/Dialog.tsx do pacote.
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

/** Selo — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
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

/** Rótulo do campo — escala de rótulo (texto curto, nunca a escala de seção). */
export function Field({
  label,
  htmlFor,
  help,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-80 flex-col gap-1.5">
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

export type ButtonVariant = "primary" | "secondary";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast hover:bg-brand-action-hover shadow-sm",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
};

/** Botão — mesma anatomia já usada em pages/admin/ui.tsx, com a variante secundária que os
 * cartões de conexão usam para "Desconectar"/"Editar". */
export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

/** Cartão de bloco — porta de `SectionCard.tsx`, só a densidade confortável (nenhum consumidor
 * desta pasta precisa da compacta que pages/admin/ui.tsx mantém para Saúde do Sistema). */
export function SectionCard({
  title,
  actions,
  children,
  bodyClassName,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  bodyClassName?: string;
}) {
  const hasHead = Boolean(title || actions);
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      {hasHead ? (
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 pb-0">
          {title ? (
            <h4 className="font-sans text-[13px] font-semibold text-text">{title}</h4>
          ) : null}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`px-4 py-3.5 ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
    </section>
  );
}

/**
 * Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). `widths` é
 * opcional (os cartões de conexão têm só duas linhas de dado, não as três do padrão de
 * pages/admin/ui.tsx) — o default preserva a forma usada quando ninguém informa a prop.
 */
export function SkeletonStack({ widths = ["30%", "70%", "50%"] }: { widths?: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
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

/** Modal — vocabulário C, a única excecao ao raio de 8px (`rounded-xl shadow-2xl`). */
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

/**
 * Checkbox animado — porta de `Checkbox.tsx` do pacote compartilhado (mesma anatomia, mesmo
 * achado de acessibilidade do `<input>` sobreposto por `opacity-0` em vez de `display:none`).
 * Único consumidor desta pasta: o liga/desliga de uma entrada `generic` do catálogo de
 * integrações, em `OtherIntegrationsTab.tsx`.
 */
const CHECKBOX_CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CHECKBOX_CIRCLE_LENGTH = 50.27; // 2·π·8, raio do círculo reconstruído
const CHECKBOX_CHECK_LENGTH = 22;
const CHECKBOX_CHECK_HIDDEN_OFFSET = 66;
const CHECKBOX_CHECK_VISIBLE_OFFSET = 42;

export function Checkbox({
  id,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <span className="group relative inline-flex h-[18px] w-[18px] flex-shrink-0">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <span
        className={`pointer-events-none absolute inset-0 flex items-center justify-center rounded-full ${disabled ? "opacity-45" : ""}`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
          className={`relative z-[1] fill-none [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5px] transition-colors ${checked ? "stroke-accent" : "stroke-border-strong group-hover:stroke-accent"}`}
        >
          <path
            d={CHECKBOX_CIRCLE_PATH}
            style={{
              strokeDasharray: CHECKBOX_CIRCLE_LENGTH,
              strokeDashoffset: checked ? CHECKBOX_CIRCLE_LENGTH : 0,
              transition: "stroke-dashoffset 0.3s linear",
            }}
          />
          <polyline
            points="1 9 7 14 15 4"
            style={{
              strokeDasharray: CHECKBOX_CHECK_LENGTH,
              strokeDashoffset: checked
                ? CHECKBOX_CHECK_VISIBLE_OFFSET
                : CHECKBOX_CHECK_HIDDEN_OFFSET,
              transition: checked
                ? "stroke-dashoffset 0.2s linear 0.15s"
                : "stroke-dashoffset 0.2s linear",
            }}
          />
        </svg>
      </span>
    </span>
  );
}
