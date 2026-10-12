import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { X } from "lucide-react";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em pages/admin/ui.tsx e
 * pages/products/ui.tsx. Aqui entram so os blocos que o `EventManager` desta pasta consome
 * (botao, campo, campo de texto multi-linha, select, dialogo, selo e o rotulo avulso) — porta
 * direta de Button.tsx/Input.tsx/Textarea.tsx/Select.tsx/Dialog.tsx/Badge.tsx/Label.tsx do
 * pacote, copiados de `pages/admin/ui.tsx` (as seis primeiras pecas ja estao la, portadas e
 * aprovadas) e do `Label.tsx` do pacote (unico componente sem equivalente local em todo o app).
 * `Select` e `Dialog` ganham aqui a prop que o `EventManager` usa e que a copia do admin nao
 * tinha (`placeholder` e `className`, respectivamente) — comportamento atual da tela
 * preservado, nao reinvencao de API. `Badge` ganha `className` pelo mesmo motivo (3 dos 6 usos
 * do `EventManager` passam classe extra para o espacamento do chip de filtro).
 */

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de formulario — vocabulario E (`h-[38px] rounded-lg border border-border-strong`). */
export function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={`h-[38px] rounded-lg border bg-surface px-2.5 font-sans text-sm text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

/** Campo de texto multi-linha — mesma anatomia do `Input` acima, sem altura fixa. */
export function Textarea({ error, className, rows = 3, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      className={`rounded-lg border bg-surface px-2.5 py-2 font-sans text-sm text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * Select — vocabulario E. Alem da assinatura ja portada em `pages/admin/ui.tsx`, ganha
 * `placeholder` (o `RadixSelect.Value` do Radix ja aceita essa prop nativamente): dois dos tres
 * usos do `EventManager` (categoria e cor do evento) dependem dela para o texto do campo vazio.
 */
export function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  "aria-label": ariaLabel,
  className,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        className={`flex h-[38px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text data-[placeholder]:text-text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-45 ${className ?? ""}`}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon>
          <SelectChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-sm text-text shadow-sm"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <SelectCheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function SelectChevronIcon() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
      <path
        d="M1 1L5 5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SelectCheckIcon() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
      <path
        d="M1 4L3.5 6.5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast hover:bg-brand-action-hover shadow-sm",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botao — mesma anatomia ja usada em pages/admin/ui.tsx/pages/pipeline/ui.tsx. */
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

/**
 * Selo — mesma anatomia (ponto + rotulo) do `Badge` de `pages/admin/ui.tsx`, com `className`:
 * o chip de filtro ativo e o contador do dropdown do `EventManager` dependem dela
 * (espacamento do botao de remover e altura/padding compactos, respectivamente).
 */
export function Badge({
  variant,
  className,
  children,
}: {
  variant: BadgeVariant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]} ${className ?? ""}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

export interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/**
 * Modal — vocabulario C, a unica excecao ao raio de 8px (`rounded-xl shadow-2xl`). Alem da
 * assinatura ja portada em `pages/admin/ui.tsx`, ganha `className`: o dialogo de evento do
 * `EventManager` usa essa prop para limitar largura/altura do seu formulario mais longo.
 */
export function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  className,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none ${className ?? ""}`}
          >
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

export interface LabelProps {
  htmlFor?: string;
  className?: string;
  children?: ReactNode;
}

/**
 * Rotulo avulso de campo — porta de `Label.tsx` do pacote, unico componente sem equivalente
 * local em todo o app (medido). Mesma classe do vocabulario "label de campo", ja em uso no
 * `label` embutido de `pages/setup/ui.tsx:85`: associa por `htmlFor`, sem o layout de coluna
 * que um campo completo impoe — o `EventManager` usa `Label` avulso em 7 lugares.
 */
export function Label({ htmlFor, className, children }: LabelProps) {
  return (
    <label
      htmlFor={htmlFor}
      className={`font-sans text-xs font-medium text-text-soft ${className ?? ""}`}
    >
      {children}
    </label>
  );
}
