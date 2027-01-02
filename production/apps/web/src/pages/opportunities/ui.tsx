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
 * pages/products/ui.tsx. Aqui entram so os blocos que o `PresalesPanel.tsx` desta pasta
 * consome (selo, botao, campo, select, dialogo, cartao de secao, estado vazio e pilha de
 * carregamento) — porta direta de Badge.tsx/Button.tsx/Field.tsx/Input.tsx/Select.tsx/
 * Dialog.tsx/SectionCard.tsx/EmptyState.tsx/Skeleton.tsx do pacote.
 *
 * Duas divergencias reais do pacote, as duas por falta de prop equivalente no uso real desta
 * pasta:
 *  - `Select` ganha `placeholder` (o pacote tem; `pages/admin/ui.tsx` nao precisava e nao
 *    portou) — a ficha de pre-vendas usa 3 selects que nascem sem valor escolhido
 *    (orientacao de marca, idioma de saida, idioma da proposta).
 *  - `Dialog` ganha `className`, mas SEM concatenar com a largura padrao: o app nao tem
 *    `tailwind-merge` (ver nota em `pages/calendar/EventManager.tsx`), e duas classes de
 *    `max-w-*` na mesma string disputariam a mesma propriedade CSS sem arbitro. O dialogo da
 *    ficha de pre-vendas precisa de `max-w-3xl` (um formulario de uma pagina inteira, nao o
 *    cartao de confirmacao de 380px que e o unico uso ate aqui) — `className`, quando
 *    informado, SUBSTITUI a largura padrao em vez de disputar com ela.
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
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 type-badge ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/** Rotulo do campo — escala de rotulo (texto curto, nunca a escala de secao). */
export function Field({
  label,
  htmlFor,
  help,
  error,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex max-w-80 flex-col gap-1.5 ${className ?? ""}`}>
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans type-aux ${error ? "text-danger" : "text-text-muted"}`}>
          {help}
        </span>
      ) : null}
    </div>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de formulario — vocabulario E (`h-[34px] rounded-lg border border-border-strong`). */
export function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean;
}

/** Campo de texto multi-linha — mesma anatomia do `Input` acima, sem altura fixa (ver `pages/reports/ui.tsx`). */
export function Textarea({ error, className, rows = 3, ...props }: TextareaProps) {
  return (
    <textarea
      rows={rows}
      className={`rounded-lg border bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/** Select — vocabulario E. `placeholder` (ver comentario do topo) e a unica diferenca para a
 * porta ja feita em `pages/admin/ui.tsx`. */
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
        className={`flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-45 ${className ?? ""}`}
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
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-sm"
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

/** Botao — mesma anatomia ja usada em `pages/admin/ui.tsx`. Esta pasta so usa as variantes
 * `primary` (padrao) e `secondary`; `ghost`/`danger` vem de la para nao fechar a porta se um
 * botao de acao secundaria/destrutiva entrar aqui depois. */
export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

/** Cartao de bloco — porta de `SectionCard.tsx`. `density` existe porque a ficha de pre-vendas
 * usa os cartoes compactos (`density="compacta"`) em todo o formulario; `confortavel` e o
 * padrao das demais telas. */
export function SectionCard({
  title,
  description,
  density = "confortavel",
  children,
}: {
  title?: string;
  /** Uma linha explicando o bloco, sob o titulo — unico consumidor desta pasta: "Documentos que vao junto". */
  description?: string;
  density?: "confortavel" | "compacta";
  children: ReactNode;
}) {
  const padding = density === "compacta" ? "px-3 py-2.5" : "px-4 py-3.5";
  const hasHead = Boolean(title || description);
  return (
    <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm">
      {hasHead ? (
        <div className={`${padding} pb-0`}>
          {title ? <h4 className="type-card-title text-text">{title}</h4> : null}
          {description ? (
            <p className="mt-0.5 max-w-[68ch] font-sans type-aux text-text-soft">{description}</p>
          ) : null}
        </div>
      ) : null}
      <div className={`${padding} ${hasHead ? "pt-2.5" : ""}`}>{children}</div>
    </section>
  );
}

/** Estado vazio — porta de `EmptyState.tsx`. */
export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). */
export function SkeletonStack() {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {["30%", "70%", "50%"].map((width) => (
        <div key={width} className="skeleton-line" style={{ width }} />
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
  /** Substitui a largura padrao (`max-w-[380px]`); nao concatena com ela (ver comentario do topo). */
  className?: string;
  /** Rodape fixo (acoes), fora da rolagem do corpo — sem ele o dialogo fica so com titulo/descricao + corpo, como ate aqui. */
  footer?: ReactNode;
  /** Repasse direto ao `RadixDialog.Content`. O popup de oportunidade (feedback do dono 12/10) usa
   * para devolver o foco ao cartao/linha que abriu, em vez do padrao do Radix (que nao sabe qual
   * elemento disparou um dialogo controlado por estado externo). */
  onCloseAutoFocus?: (event: Event) => void;
}

/** Modal — vocabulario C, a unica excecao ao raio de 8px (`rounded-xl shadow-2xl`). */
export function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  className,
  footer,
  onCloseAutoFocus,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content
            // o Radix já marca o Content como role="dialog" por padrão, mas não marca
            // aria-modal — os dois ficam explícitos aqui (mesmo padrão de CommandMenu.tsx).
            role="dialog"
            aria-modal="true"
            onCloseAutoFocus={onCloseAutoFocus}
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full flex-col gap-3.5 overflow-hidden rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none ${className ?? "max-w-[380px]"}`}
          >
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="type-card-title text-text">{title}</RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline-solid focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans type-aux text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            <div className="flex-1 overflow-y-auto">{children}</div>
            {footer ? <div className="flex-shrink-0">{footer}</div> : null}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
