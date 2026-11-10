import { useEffect, useRef, useState } from "react";
import type {
  ButtonHTMLAttributes,
  ChangeEvent,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import {
  Dialog as RadixDialog,
  DropdownMenu,
  Select as RadixSelect,
  Tabs as RadixTabs,
} from "radix-ui";
import { X } from "lucide-react";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  CartesianGrid,
  Line,
  LineChart as RechartsLineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma tecnica ja usada em pages/products/ui.tsx e
 * pages/pipeline/ui.tsx. Aqui entram so os blocos que o lote Administracao consome
 * (selo, botao, campo, select, dialogo, abas, cartao de secao, estado vazio, pilha de
 * carregamento e o grafico de linha de CPU/memoria) — porta direta de Badge.tsx/Button.tsx/
 * Field.tsx/Input.tsx/Select.tsx/Dialog.tsx/Tabs.tsx/SectionCard.tsx/EmptyState.tsx/
 * Skeleton.tsx/LineChart.tsx do pacote, sem o `ChartContainer` generico (aqui so ha um
 * consumidor por grafico, nao precisa do contexto de config por `data-chart`). `Tabs` sai sem
 * a camada de animacao (`motion/react`, que nao e dependencia direta de `apps/web` — mesma
 * lacuna ja registrada em pages/opportunities/OpportunityDetailPage.tsx). `Select` segue a
 * mesma correcao de vocabulario ja feita em pages/products/ui.tsx (`h-[34px] rounded-lg
 * border-border-strong`, vocabulario E) — a versao do pacote ainda usa `h-8 rounded-ds` com a
 * borda fraca, o defeito medido em `/app/admin/organization`.
 *
 * Consumo de IA (AdminAiUsagePage/HistoricoDeMetricaModal) entra depois e traz 3 pecas que
 * faltavam aqui: `DataTable` (porta de pages/reports/ui.tsx, sobre `@tanstack/react-table`
 * direto) e `KpiCard`/`KpiRow` (porta de pages/patterns/ui.tsx). As tres mantem a API do
 * pacote; `Tabs`, `SkeletonStack` e `Dialog` ja existentes nao mantinham — `Tabs` nao tinha
 * modo controlado (`value`+`onValueChange`, so `defaultValue`), `SkeletonStack` nao aceitava
 * `widths` (so a pilha fixa de 3 linhas) e `Dialog` nao aceitava `className` (so o
 * `max-w-[380px]` fixo). As tres ganharam a prop que faltava, preservando o comportamento das
 * chamadas que ja existiam — nenhuma delas passava essas props antes.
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

/**
 * Checkbox animado — porta de `Checkbox.tsx` do pacote compartilhado, mesma anatomia e mesmo
 * achado de acessibilidade ja usado em `pages/integrations/ui.tsx` (`<input>` sobreposto por
 * `opacity-0` em vez de `display:none`). Unico consumidor desta pasta: o interruptor de
 * "permitir aprovacao de desconto acima do teto" em `AdminCommercialRulesPage.tsx`.
 */
const CHECKBOX_CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CHECKBOX_CIRCLE_LENGTH = 50.27; // 2·π·8, raio do circulo reconstruido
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
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0 disabled:cursor-not-allowed text-xs"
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

/** Select — vocabulario E, a mesma correcao de pages/products/ui.tsx (ver comentario do topo). */
export function Select({
  id,
  value,
  onValueChange,
  options,
  disabled,
  "aria-label": ariaLabel,
  className,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        className={`flex h-[34px] items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-45 ${className ?? "w-full"}`}
      >
        <RadixSelect.Value className="whitespace-nowrap" />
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
  // Terceira variante (Pipelines/Duplicatas/Atualizacoes): acao secundaria dentro de uma linha
  // ja densa (mover/editar/ativar etapa, "escolher" numa comparacao), mesma anatomia de
  // pages/tasks/ui.tsx e pages/meetings/ui.tsx.
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
  // Quarta variante (Usuarios e equipes): acao destrutiva (desativar/remover equipe ou
  // usuario), mesma anatomia de pages/approvals/ui.tsx ("Rejeitar").
  danger: "border-danger bg-surface text-danger hover:bg-danger-bg",
};

/** Botao — mesma anatomia ja usada em CreateProductDialog.tsx/pages/pipeline/ui.tsx, com a
 * segunda e terceira variante que este lote precisa (acoes nao-destrutivas como "Testar
 * conexao" e acoes densas em linha de tabela). */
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

/**
 * CMCRM-049 (QA F4, reteste R4, quarta rodada do mesmo defeito) — a rodada anterior trocou a
 * pilha de botões por UM gatilho "Ações" abaixo de `sm`, mas o gatilho continuava sendo um
 * `Button` com TEXTO: em 390px a célula de ações não tem largura pra "Ações" inteiro, e o
 * achado desta rodada (x=341–403, aparece "Aç") é exatamente esse texto cortado — o menu em
 * si sempre abriu certo, o defeito é só visual, no gatilho. Em vez de apostar que o texto vai
 * caber em alguma largura de tela ainda menor no futuro, o gatilho abaixo de `sm` deixa de ter
 * texto: ícone "⋯" (três pontos, universal para "mais ações"), largura FIXA pequena
 * (`h-8 w-8`, não depende do texto de rótulo nenhum, então não tem como cortar) — e
 * `aria-label` carrega o que o texto visível carregava, para leitor de tela (`ariaLabel`,
 * exigido pelo chamador: no uso real de `AdminUsersPage.tsx` é "Ações do usuário <nome>", pra
 * diferenciar as linhas quando há mais de um gatilho "⋯" na mesma tabela).
 *
 * `onCloseAutoFocus` com `preventDefault`: um item aqui tipicamente abre outro diálogo
 * (`Dialog`, controlado por fora, nunca aninhado dentro deste menu — ver `trigger` de
 * `UserLifecycleDialogs.tsx`/`EditUserAccessDialog.tsx`). Sem isso, o retorno de foco padrão
 * do Radix para o gatilho disputa com o foco do diálogo recém-aberto no mesmo ciclo (mesmo
 * achado do radix-ui/primitives#1836).
 */
export function RowActionsMenu({
  ariaLabel = "Ações",
  className = "",
  children,
}: {
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-text-soft transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
        >
          <span aria-hidden="true" className="text-base leading-none">
            ⋯
          </span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="z-50 min-w-[170px] rounded-lg border border-border bg-surface p-1.5 shadow-sm"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Item do menu de `RowActionsMenu` — `onSelect` só dispara se o item não estiver desabilitado
 * (Radix já bloqueia clique/teclado em `disabled`, isto cobre seleção programática). */
export function RowActionsMenuItem({
  onSelect,
  disabled,
  title,
  variant = "default",
  children,
}: {
  onSelect: () => void;
  disabled?: boolean;
  title?: string;
  variant?: "default" | "danger";
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      title={title}
      onSelect={() => {
        if (!disabled) onSelect();
      }}
      className={`cursor-pointer rounded-md px-2.5 py-2 font-sans text-xs outline-none data-[highlighted]:bg-mist data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45 ${
        variant === "danger"
          ? "text-danger data-[highlighted]:text-danger"
          : "text-text data-[highlighted]:text-accent"
      }`}
    >
      {children}
    </DropdownMenu.Item>
  );
}

export interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  onRowClick?: (row: TData) => void;
  pageSize?: number;
  emptyMessage?: string;
  caption?: string;
  className?: string;
}

/**
 * Tabela — porta de `DataTable.tsx` do pacote compartilhado sobre `@tanstack/react-table`
 * direto, mesma reimplementacao local ja usada em pages/reports/ui.tsx (e pipeline/, tasks/,
 * meetings/); unico consumidor desta pasta: o recorte de consumo de IA (Consumo de IA). Sem
 * `selectable`, que nenhuma tabela deste lote usa.
 */
export function DataTable<TData>({
  columns,
  data,
  getRowId,
  onRowClick,
  pageSize = 10,
  emptyMessage = "Nenhum registro encontrado.",
  caption,
  className = "",
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    getRowId,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const rows = table.getRowModel().rows;
  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const firstRow = total === 0 ? 0 : pageIndex * currentPageSize + 1;
  const lastRow = Math.min(total, (pageIndex + 1) * currentPageSize);

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full border-collapse font-sans text-xs">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  const rotuloDoCabecalho = header.column.columnDef.header;
                  const cabecalhoTemNome =
                    typeof rotuloDoCabecalho === "string" ? rotuloDoCabecalho.trim() !== "" : true;
                  const canSort = header.column.getCanSort() && cabecalhoTemNome;
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={
                        sortState === "asc"
                          ? "ascending"
                          : sortState === "desc"
                            ? "descending"
                            : "none"
                      }
                      className={`h-9 whitespace-nowrap border-b border-border px-2.5 type-th text-text-muted ${
                        align === "right" ? "text-right" : "text-left"
                      }`}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          className={`-my-2 inline-flex h-9 items-center gap-1 font-mono uppercase tracking-[0.05em] text-text-muted hover:text-text ${
                            align === "right" ? "flex-row-reverse" : ""
                          }`}
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <SortIcon direction={sortState} />
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-2.5 py-6 text-center text-text-muted">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={onRowClick ? `Abrir detalhes da linha ${row.index + 1}` : undefined}
                  className={`border-b border-border last:border-b-0 hover:bg-mist ${
                    onRowClick
                      ? "cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
                      : ""
                  }`}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onRowClick(row.original);
                          }
                        }
                      : undefined
                  }
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        className={`h-9 px-2.5 text-text ${align === "right" ? "text-right tabular-nums" : ""}`}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {total > currentPageSize ? (
        <div className="flex items-center justify-between font-sans type-aux text-text-muted">
          <span>
            {firstRow}–{lastRow} de {total}
          </span>
          <div className="flex gap-1.5">
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Próxima
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SortIcon({ direction }: { direction: false | "asc" | "desc" }) {
  return (
    <svg
      width="8"
      height="10"
      viewBox="0 0 8 10"
      fill="none"
      aria-hidden="true"
      className="flex-shrink-0"
    >
      <path d="M4 0L7 3.5H1L4 0Z" fill="currentColor" opacity={direction === "asc" ? 1 : 0.35} />
      <path d="M4 10L1 6.5H7L4 10Z" fill="currentColor" opacity={direction === "desc" ? 1 : 0.35} />
    </svg>
  );
}

/**
 * Cartao de bloco — porta de `SectionCard.tsx`. `density` so existe porque Saude do Sistema
 * usa os cartoes compactos dos indicadores; o padrao (`confortavel`) e o das demais telas.
 * `headingLevel` (padrao 4, o nivel ja usado por toda tela deste lote que nao o informa)
 * existe para a Privacidade aninhar um sub-bloco ("Regras estruturais reais") dentro da
 * hierarquia de titulo da pagina, igual `DetailCard.tsx`/`AdminAiRunsPage.tsx` ja fazem com o
 * `SectionCard` do pacote.
 */
export function SectionCard({
  title,
  description,
  density = "confortavel",
  headingLevel = 4,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  /** Uma linha explicando o bloco, sob o titulo — unico consumidor desta pasta: Politica de senha. */
  description?: string;
  density?: "confortavel" | "compacta";
  headingLevel?: 2 | 3 | 4;
  actions?: ReactNode;
  children: ReactNode;
  /** Classes do cartao inteiro — unico consumidor: Autonomia (`min-w-0`, ver o comentario lá). */
  className?: string;
  bodyClassName?: string;
}) {
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const padding = density === "compacta" ? "px-3 py-2.5" : "px-4 py-3.5";
  const hasHead = Boolean(title || description || actions);
  return (
    <section
      className={`flex min-w-0 flex-col rounded-lg border border-border bg-surface shadow-sm ${className ?? ""}`}
    >
      {hasHead ? (
        <div className={`flex flex-wrap items-start justify-between gap-3 ${padding} pb-0`}>
          <div className="min-w-0">
            {title ? <Heading className="type-card-title text-text">{title}</Heading> : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans type-aux text-text-soft">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`min-w-0 ${padding} ${hasHead ? "pt-2.5" : ""} ${bodyClassName ?? ""}`}>
        {children}
      </div>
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

/**
 * Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). `widths` so
 * existe porque Consumo de IA usa duas pilhas com contagem e proporcao diferentes da pilha
 * padrao (3 linhas, 30/70/50%); as demais chamadas desta pasta nao passam a prop e continuam
 * exatamente iguais.
 */
export function SkeletonStack({ widths = ["30%", "70%", "50%"] }: { widths?: string[] } = {}) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

/** Serie curta do indicador — porta de `Sparkline.tsx`, so o traco (sem StatTile/MeterTile). */
function Sparkline({ points }: { points: number[] }) {
  if (points.length === 0) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  // Serie constante nao tem variacao para desenhar — sem esta guarda o fallback nivelaria todo
  // ponto na mesma altura, uma linha reta que o olho le como "cartao cheio" sem motivo.
  if (max === min) return null;
  const range = max - min;
  const stepX = 64 / (points.length - 1 || 1);
  const coords = points.map((value, index) => {
    const x = index * stepX;
    const y = 20 - ((value - min) / range) * 18;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const headCoords = coords.slice(-3).join(" ");
  const lastCoord = coords.at(-1)!;
  return (
    <svg
      className="mt-0.5 h-[22px] w-full"
      viewBox="0 0 64 22"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline
        points={coords.join(" ")}
        fill="none"
        stroke="var(--neutral-300)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polyline
        points={headCoords}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={Number(lastCoord.split(",")[0])}
        cy={Number(lastCoord.split(",")[1])}
        r="2.5"
        fill="var(--accent)"
        stroke="var(--surface)"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/**
 * Cartao de indicador com anatomia unica — porta de `KpiCard.tsx`/`KpiRow.tsx`, mesma
 * reimplementacao local ja usada em pages/patterns/ui.tsx (e pipeline/, tasks/, today/); unico
 * consumidor desta pasta: os indicadores do ciclo em Consumo de IA.
 */
export function KpiCard({
  label,
  value,
  scale,
  delta,
  caption,
  sparklinePoints,
}: {
  label: string;
  value: string;
  scale?: string;
  delta?: { text: string; trend: "positivo" | "negativo" | "neutro" };
  caption?: string;
  sparklinePoints?: number[];
}) {
  const deltaTrendClasses: Record<"positivo" | "negativo" | "neutro", string> = {
    positivo: "text-success",
    negativo: "text-danger",
    neutro: "text-text-muted",
  };
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm">
      <span className="type-eyebrow text-text-muted">{label}</span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="type-kpi text-text">
          {value}
          {scale ? (
            <span className="ml-1 font-sans text-xs font-medium text-text-muted">{scale}</span>
          ) : null}
        </span>
        {delta ? (
          <span className={`type-badge ${deltaTrendClasses[delta.trend]}`}>{delta.text}</span>
        ) : null}
      </div>
      {caption ? <span className="font-sans type-aux text-text-muted">{caption}</span> : null}
      {sparklinePoints ? <Sparkline points={sparklinePoints} /> : null}
    </div>
  );
}

type KpiColumns = 2 | 3 | 4;

export function KpiRow({ columns = 4, children }: { columns?: KpiColumns; children: ReactNode }) {
  const columnClasses: Record<KpiColumns, string> = {
    2: "grid-cols-2",
    3: "grid-cols-2 lg:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
  };
  return <div className={`grid gap-2.5 ${columnClasses[columns]}`}>{children}</div>;
}

export type DataPanelTone = "neutro" | "sucesso" | "alerta" | "perigo";

const dataPanelToneClasses: Record<DataPanelTone, string> = {
  neutro: "text-text",
  sucesso: "text-success",
  alerta: "text-warning",
  perigo: "text-danger",
};

/**
 * Painel de dado — rotulo pequeno mono em caixa alta em cima, valor mono em destaque embaixo;
 * porta da peca criada em AdminSubscriptionPage.tsx (Fase de feedback 12/10, censo do PreSales)
 * para o resto do lote Administracao. Substitui a antiga linha de rotulo a esquerda / valor a
 * direita (reprovada pelo dono em telas de 1600px) nas telas que ainda a usavam.
 */
export function DataPanel({
  label,
  value,
  tone = "neutro",
  testId,
}: {
  label: string;
  value: string;
  tone?: DataPanelTone;
  testId?: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-page-bg p-3">
      <span className="block type-meta uppercase text-text-muted">{label}</span>
      <span
        className={`mt-1 block text-sm font-extrabold font-mono ${dataPanelToneClasses[tone]}`}
        data-testid={testId}
      >
        {value || "—"}
      </span>
    </div>
  );
}

type DataPanelGridCount = 1 | 2 | 3 | 4 | 5 | 6;

const dataPanelGridColumnClasses: Record<DataPanelGridCount, string> = {
  1: "",
  2: "md:grid-cols-2",
  3: "md:grid-cols-3",
  4: "md:grid-cols-2 xl:grid-cols-4",
  5: "md:grid-cols-2 xl:grid-cols-3",
  6: "md:grid-cols-2 xl:grid-cols-3",
};

/** Grade de `DataPanel` — o numero de colunas acompanha o numero de paineis visiveis, nunca uma
 * coluna vazia (ver anatomia em `DataPanel`, acima). */
export function DataPanelGrid({
  count,
  children,
}: {
  count: DataPanelGridCount;
  children: ReactNode;
}) {
  return (
    <div className={`grid grid-cols-1 gap-4 ${dataPanelGridColumnClasses[count]}`}>{children}</div>
  );
}

export interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Sobrepoe `max-w-[380px]` — unico consumidor: HistoricoDeMetricaModal (`max-w-3xl`, grafico). */
  className?: string;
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
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none ${className ?? ""}`}
          >
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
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
              <RadixDialog.Description className="font-sans type-aux text-text-soft">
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

export interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
  icon?: ReactNode;
}

/**
 * Abas — porta de `Tabs.tsx` do pacote compartilhado, so o que o lote Administracao usa; sem a
 * camada de animacao, ver comentario do topo. `value`+`onValueChange` (modo controlado) entra
 * com Consumo de IA, que troca de recorte (usuario/agente/tarefa/gatilho/provedor) refazendo a
 * consulta — sem controle, a troca de aba so mudaria o estado interno daqui, sem avisar a
 * pagina. Passar so um dos dois deixaria as abas travadas; por isso andam juntos, e o
 * componente continua nao-controlado (`defaultValue`) quando nenhum dos dois e passado — mesma
 * regra do pacote original.
 */
export function Tabs({
  items,
  defaultValue,
  ariaLabel,
  value,
  onValueChange,
  wrap = false,
}: {
  items: TabItem[];
  defaultValue?: string;
  ariaLabel: string;
  value?: string;
  onValueChange?: (value: string) => void;
  /**
   * CMCRM-049 (reteste R2 F4, 390px): o padrão desta função é rolagem horizontal com máscara de
   * "há mais abas" (porta de `CompanyDetailPage.tsx`) — em `AdminUsersPage.tsx` isso deixava a
   * última aba ("Política de senha") visível só pela metade do ícone, sem rótulo, na borda da
   * viewport em 390px: a máscara avisa que há mais, mas não impede o corte NO MEIO de uma aba.
   * `wrap` é o opt-in (default false, ninguém mais muda de comportamento) para o grupo de abas
   * quebrar em mais de uma linha em vez de rolar — toda aba continua inteira (ícone + rótulo),
   * exatamente a alternativa "rótulo visível" que o achado pede.
   */
  wrap?: boolean;
}) {
  const [, setUncontrolledValue] = useState<string | undefined>(
    () => defaultValue ?? items[0]?.value,
  );
  const rootProps =
    value !== undefined && onValueChange !== undefined
      ? { value, onValueChange }
      : { defaultValue: defaultValue ?? items[0]?.value, onValueChange: setUncontrolledValue };
  const listRef = useRef<HTMLDivElement>(null);
  const [hasMoreTabs, setHasMoreTabs] = useState(false);

  /**
   * CMCRM-049 (achado reaberto da F4, 390px): mesma máscara de "há mais abas" portada de
   * `CompanyDetailPage.tsx` — sem ela a faixa corta em telas estreitas sem indício de que a
   * última aba (ex. "Política de senha" em Usuários) continua ali, só fora da vista. Não entra
   * em jogo no modo `wrap`: nada rola, então não há "mais abas" escondidas para avisar.
   */
  useEffect(() => {
    if (wrap) return;
    const el = listRef.current;
    if (!el) return;
    const updateMask = () => {
      const hasOverflow = el.scrollWidth > el.clientWidth;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setHasMoreTabs(hasOverflow && !atEnd);
    };
    updateMask();
    el.addEventListener("scroll", updateMask);
    const observer = new ResizeObserver(updateMask);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", updateMask);
      observer.disconnect();
    };
  }, [items, wrap]);

  return (
    <RadixTabs.Root {...rootProps} className="min-w-0">
      <RadixTabs.List
        ref={listRef}
        aria-label={ariaLabel}
        className={
          wrap
            ? "flex flex-wrap gap-1 rounded-2xl bg-mist p-1"
            : `flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-mist p-1 ${hasMoreTabs ? "[mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]" : ""}`
        }
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className="relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 type-button-sm text-text-soft [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0 hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-contrast"
          >
            <span aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content
          key={item.value}
          value={item.value}
          className="pt-4 font-sans type-aux text-text"
        >
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

export interface LineChartSeries {
  key: string;
  label: string;
}

export interface LineChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

interface LinhaTooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
}

function LinhaTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: LinhaTooltipPayloadItem[];
  label?: string | number;
  formatValue: (value: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="grid min-w-[8rem] gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans type-aux shadow-sm">
      {label !== undefined ? <div className="font-medium text-text">{label}</div> : null}
      {payload.map((item, index) => (
        <div key={index} className="flex items-center gap-2">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
            style={{ backgroundColor: item.color }}
          />
          <span className="flex-1 text-text-muted">{item.name}</span>
          <span className="font-mono font-medium text-text tabular-nums">
            {formatValue(Number(item.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Grafico de linha — porta direta de `LineChart.tsx` do pacote, sem o `ChartContainer`
 * generico. Esta tela so plota uma serie por grafico (CPU, Memoria), mas a forma aceita
 * mais de uma para nao fechar a porta se um indicador futuro precisar comparar duas.
 */
export function LineChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
  animate = true,
}: {
  data: LineChartDatum[];
  series: LineChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
  animate?: boolean;
}) {
  if (data.length === 0 || series.length === 0) return null;

  return (
    <div
      className={`aspect-[2/1] max-h-[22.5rem] min-h-[12.5rem] w-full [&_.recharts-cartesian-axis-tick_text]:fill-text-muted ${className ?? ""}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <RechartsLineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="category" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tickFormatter={(value: number) => formatValue(value)}
            width={40}
          />
          <Tooltip content={<LinhaTooltip formatValue={formatValue} />} />
          {series.map((s, index) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={index === 0 ? "var(--chart-1)" : "var(--chart-2)"}
              strokeWidth={2}
              dot={{ r: 3 }}
              isAnimationActive={animate}
            />
          ))}
        </RechartsLineChart>
      </ResponsiveContainer>
    </div>
  );
}
