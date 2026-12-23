/**
 * Peças comuns de formulário (23/12/2026), no padrão do CMPCP: popup largo com cabeçalho e rodapé
 * fixos, grade de 12 colunas, blocos por assunto, rótulo sem caixa alta, erro junto do campo e
 * Cancelar antes da ação principal, à direita. Os controles são dimensionados pela folha
 * `.formulario` (`styles.css`), que vale também para os campos compartilhados (CNPJ, campos
 * personalizados, dono) sem cada um repetir classe.
 */
import {
  cloneElement,
  isValidElement,
  useId,
  useRef,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { Check, ChevronDown, X } from "lucide-react";

/** Fração da linha a partir de 768px; abaixo disso todo campo ocupa a linha inteira. */
export type Largura = "curto" | "medio" | "metade" | "largo" | "inteiro";

/** Larguras do CMPCP: confirmação 448, cadastro curto 600, cadastro/edição longa 768. */
export type TamanhoDoPopup = "confirmacao" | "curto" | "longo";

const LARGURA_DO_POPUP: Record<TamanhoDoPopup, string> = {
  confirmacao: "max-w-md",
  curto: "max-w-[600px]",
  longo: "max-w-3xl",
};

const PRIMEIRO_CAMPO =
  'input:not([type="hidden"]):not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [role="combobox"]:not([disabled])';

export interface FormDialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  tamanho?: TamanhoDoPopup;
  /** Campo que recebe o foco ao abrir; sem ele, o primeiro campo do formulário. */
  initialFocusId?: string;
}

export function FormDialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  tamanho = "curto",
  initialFocusId,
}: FormDialogProps) {
  const corpo = useRef<HTMLDivElement>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content
            aria-modal="true"
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl outline-none ${LARGURA_DO_POPUP[tamanho]}`}
            {...(description ? {} : { "aria-describedby": undefined })}
            onOpenAutoFocus={(evento) => {
              const alvo =
                (initialFocusId ? document.getElementById(initialFocusId) : null) ??
                corpo.current?.querySelector<HTMLElement>(PRIMEIRO_CAMPO);
              if (!alvo) return;
              evento.preventDefault();
              alvo.focus();
            }}
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
              <div className="flex min-w-0 flex-col gap-0.5">
                <RadixDialog.Title className="font-mono text-sm font-bold text-text">
                  {title}
                </RadixDialog.Title>
                {description ? (
                  <RadixDialog.Description className="font-sans text-xs text-text-soft">
                    {description}
                  </RadixDialog.Description>
                ) : null}
              </div>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            <div ref={corpo} className="formulario formulario-corpo">
              {children}
            </div>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Grade({ children }: { children: ReactNode }) {
  return <div className="formulario-grade">{children}</div>;
}

/** Bloco por assunto: título curto, linha superior (menos no primeiro) e a própria grade. */
export function Secao({ titulo, children }: { titulo: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="formulario-secao">
      <h3 id={id} className="font-mono text-xs font-bold text-text">
        {titulo}
      </h3>
      <Grade>{children}</Grade>
    </div>
  );
}

export interface CampoProps {
  label: string;
  htmlFor: string;
  /** Texto abaixo do campo: ajuda ou, com `error`, a mensagem de erro. */
  help?: string;
  error?: boolean;
  largura?: Largura;
  className?: string;
  children: ReactNode;
}

export function Campo({
  label,
  htmlFor,
  help,
  error,
  largura,
  className = "",
  children,
}: CampoProps) {
  const idDoTexto = `${htmlFor}-ajuda`;
  const controle =
    help && isValidElement(children)
      ? cloneElement(children as ReactElement<Record<string, unknown>>, {
          "aria-describedby": idDoTexto,
          "aria-invalid": error || undefined,
        })
      : children;
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`} data-largura={largura}>
      <label htmlFor={htmlFor} className="font-mono text-xs font-bold text-text-soft">
        {label}
      </label>
      {controle}
      {help ? (
        <span
          id={idDoTexto}
          role={error ? "alert" : undefined}
          className={`font-sans text-xs ${error ? "text-danger" : "text-text-muted"}`}
        >
          {help}
        </span>
      ) : null}
    </div>
  );
}

export function Input({
  error,
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  return (
    <input
      aria-invalid={error || undefined}
      className={`border-border-strong bg-surface text-text ${className}`}
      {...props}
    />
  );
}

export interface SelecaoProps {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/** Lista de opções (Radix) com o mesmo tamanho dos outros campos. */
export function Selecao({ id, value, onValueChange, options, disabled, ...aria }: SelecaoProps) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        {...aria}
        className="flex items-center justify-between gap-2 border-border-strong bg-surface text-left text-text data-[placeholder]:text-text-muted"
      >
        <RadixSelect.Value />
        <RadixSelect.Icon>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-60 min-w-(--radix-select-trigger-width) overflow-hidden rounded border border-border bg-surface font-mono text-xs text-text shadow-lg"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between gap-2 rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-bold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <Check aria-hidden="true" className="h-3 w-3" />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

export interface AcoesProps {
  /** Rótulo da ação principal. */
  rotulo: string;
  rotuloEnviando?: string;
  enviando?: boolean;
  desabilitado?: boolean;
  /** Sem ele a ação principal envia o `<form>` em volta. */
  onConfirmar?: () => void;
  /** Sem ele o Cancelar fecha o popup em volta. */
  onCancelar?: () => void;
  perigo?: boolean;
  testId?: string;
  /** Ação secundária, à esquerda (ex.: Remover). */
  extra?: ReactNode;
}

const BOTAO =
  "inline-flex h-7.5 items-center justify-center gap-1.5 rounded border px-2.5 font-mono text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

/** Barra de ações presa ao pé do formulário: Cancelar e a ação principal, à direita. */
export function Acoes({
  rotulo,
  rotuloEnviando = "Salvando…",
  enviando = false,
  desabilitado = false,
  onConfirmar,
  onCancelar,
  perigo = false,
  testId,
  extra,
}: AcoesProps) {
  const cancelar = (
    <button
      type="button"
      onClick={onCancelar}
      disabled={enviando}
      className={`${BOTAO} border-border-strong bg-surface text-text hover:bg-mist`}
    >
      Cancelar
    </button>
  );
  const cores = perigo
    ? "border-danger bg-danger text-white"
    : "border-transparent bg-brand-action text-brand-action-contrast hover:bg-brand-action-hover";
  return (
    <div className="formulario-acoes">
      {extra ? <div className="mr-auto">{extra}</div> : null}
      {onCancelar ? cancelar : <RadixDialog.Close asChild>{cancelar}</RadixDialog.Close>}
      <button
        type={onConfirmar ? "button" : "submit"}
        onClick={onConfirmar}
        data-testid={testId}
        disabled={enviando || desabilitado}
        className={`${BOTAO} ${cores}`}
      >
        {enviando ? rotuloEnviando : rotulo}
      </button>
    </div>
  );
}
