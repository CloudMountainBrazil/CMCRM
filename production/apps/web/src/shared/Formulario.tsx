/**
 * Peças comuns de formulário (23/12/2026), no padrão do CMPCP: popup largo com cabeçalho e rodapé
 * fixos, grade de 4 colunas (2 entre 640 e 1023 px, 1 abaixo), blocos por assunto, rótulo sem caixa alta, erro junto do campo e
 * Cancelar antes da ação principal, à direita. Os controles são dimensionados pela folha
 * `.formulario` (`styles.css`), que vale também para os campos compartilhados (CNPJ, campos
 * personalizados, dono) sem cada um repetir classe.
 */
import {
  cloneElement,
  isValidElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { Check, ChevronDown, X } from "lucide-react";
import { formatCnpj } from "./cnpj-format.js";
import { avisoDoNumero, escreverNumero, lerInteiro, lerNumero } from "./numero.js";

/**
 * Colunas que o conteúdo pede, na grade de 4: `curto`/`medio` = 1 (CNPJ, tipo, valor, data),
 * `metade`/`largo` = 2 (nome, razão social, empresa, domínio), `tres` = 3, `inteiro` = a linha.
 */
export type Largura = "curto" | "medio" | "metade" | "largo" | "tres" | "inteiro";

/** Confirmação 560, popup de 1 a 3 campos 672, cadastro e edição 1200 (decisão do dono, 23/12). */
export type TamanhoDoPopup = "confirmacao" | "curto" | "longo";

const LARGURA_DO_POPUP: Record<TamanhoDoPopup, string> = {
  confirmacao: "max-w-[560px]",
  curto: "max-w-[672px]",
  longo: "max-w-[1200px]",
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
  // Popup aberto por estado (sem `trigger`): o Radix não sabe quem abriu e o foco caía no corpo.
  const quemAbriu = useRef<HTMLElement | null>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
          <RadixDialog.Content
            aria-modal="true"
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-3rem)] w-full flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl outline-none ${LARGURA_DO_POPUP[tamanho]}`}
            {...(description ? {} : { "aria-describedby": undefined })}
            onOpenAutoFocus={(evento) => {
              quemAbriu.current = document.activeElement as HTMLElement | null;
              const alvo =
                (initialFocusId ? document.getElementById(initialFocusId) : null) ??
                corpo.current?.querySelector<HTMLElement>(PRIMEIRO_CAMPO);
              if (!alvo) return;
              evento.preventDefault();
              alvo.focus();
            }}
            onCloseAutoFocus={(evento) => {
              if (trigger || !quemAbriu.current?.isConnected) return;
              evento.preventDefault();
              quemAbriu.current.focus();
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
                className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent"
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

type ExibicaoProps = InputHTMLAttributes<HTMLInputElement> & { error?: boolean };

/**
 * Número formatado SÓ na exibição: sem foco mostra a máscara; com foco, o texto que a pessoa
 * digitou. O valor do formulário (e o que vai para a API) nunca passa pela máscara.
 */
function InputFormatado({
  value,
  formatar,
  type,
  onFocus,
  onBlur,
  ...props
}: ExibicaoProps & { formatar: (cru: string) => string }) {
  const [emEdicao, setEmEdicao] = useState(false);
  const focado = useRef<HTMLInputElement | null>(null);
  // Trocar a máscara pelo texto cru desfaz a seleção e o cursor vai para o fim: quem digitava o
  // valor novo o ACRESCENTAVA ao antigo ("10" + "0,5" = 100,5, gravado sem aviso).
  useLayoutEffect(() => {
    if (emEdicao && focado.current === document.activeElement) focado.current?.select();
  }, [emEdicao]);
  const cru = value === undefined || value === null ? "" : String(value);
  return (
    <Input
      {...props}
      type={emEdicao ? type : "text"}
      value={emEdicao ? cru : formatar(cru)}
      onFocus={(evento) => {
        focado.current = evento.target;
        setEmEdicao(true);
        onFocus?.(evento);
      }}
      onBlur={(evento) => {
        setEmEdicao(false);
        onBlur?.(evento);
      }}
    />
  );
}

/** `R$ 185.000,00`; texto que não é número (ou já pontuado como milhar) fica como está. */
export function formatarReais(cru: string): string {
  if (!/^\s*\d+([.,]\d{1,2})?\s*$/.test(cru)) return cru;
  return Number(cru.trim().replace(",", ".")).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

/**
 * Campo de número: sempre texto (`type="number"` descarta `1.234,56` sem avisar) e com o aviso
 * logo abaixo quando o digitado não pode ser gravado. A leitura é de `lerNumero`/`lerInteiro`.
 */
export function InputNumero({
  inteiro = false,
  value,
  error,
  type: _type,
  ...props
}: ExibicaoProps & { inteiro?: boolean }) {
  const aviso = avisoDoNumero(String(value ?? ""), inteiro);
  return (
    <>
      <Input
        inputMode={inteiro ? "numeric" : "decimal"}
        {...props}
        className={`campo-numero ${props.className ?? ""}`}
        type="text"
        value={value ?? ""}
        error={error || aviso !== null}
        aria-invalid={aviso ? true : undefined}
      />
      {aviso ? <AvisoDoCampo texto={aviso} /> : null}
    </>
  );
}

function AvisoDoCampo({ texto }: { texto: string }) {
  return (
    <span role="alert" className="font-sans text-xs text-danger">
      {texto}
    </span>
  );
}

/**
 * O mesmo campo para estado que guarda número: entrega `null` em branco, o número quando dá para
 * ler e o texto cru quando não dá (para a tela ou o servidor recusarem, nunca gravar zero).
 */
export function InputDeNumero({
  valor,
  aoMudar,
  inteiro = false,
  ...props
}: Omit<ExibicaoProps, "value" | "onChange"> & {
  valor: number | string | null | undefined;
  aoMudar: (valor: number | string | null) => void;
  inteiro?: boolean;
}) {
  const [texto, setTexto] = useState(() => escreverNumero(valor));
  const ler = (cru: string) => {
    if (!cru.trim()) return null;
    const numero = inteiro ? lerInteiro(cru) : lerNumero(cru);
    return Number.isNaN(numero) ? cru : numero;
  };
  // valor trocado por fora (recarga, limpar filtro) vence o texto digitado
  const mostrado = ler(texto) === (valor ?? null) ? texto : escreverNumero(valor);
  return (
    <InputNumero
      {...props}
      inteiro={inteiro}
      value={mostrado}
      onChange={(evento) => {
        setTexto(evento.target.value);
        aoMudar(ler(evento.target.value));
      }}
    />
  );
}

export function InputDeReais({ type: _type, value, ...props }: ExibicaoProps) {
  const aviso = avisoDoNumero(String(value ?? ""));
  return (
    <>
      <InputFormatado
        inputMode="decimal"
        {...props}
        type="text"
        value={value}
        error={aviso !== null}
        formatar={formatarReais}
      />
      {aviso ? <AvisoDoCampo texto={aviso} /> : null}
    </>
  );
}

export function InputDeCnpj(props: ExibicaoProps) {
  return <InputFormatado inputMode="numeric" {...props} formatar={formatCnpj} />;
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
