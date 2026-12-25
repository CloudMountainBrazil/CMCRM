import { celula } from "../../shared/celula.js";
import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { Select as RadixSelect, Tabs as RadixTabs } from "radix-ui";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  Bar,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  Pie,
  LabelList,
  BarChart as RechartsBarChart,
  LineChart as RechartsLineChart,
  PieChart as RechartsPieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md) — peças locais do lote
 * Inteligência, reaproveitadas por `ReportsPage.tsx`, `ManualReportsPanel.tsx`,
 * `AiAnalysisPage.tsx` e `ValueAccuracyTab.tsx` (mesma pasta): sem o import do pacote
 * compartilhado, mesma técnica já usada em `OpportunitiesPage.tsx`/`LeadsPage.tsx`
 * (Select/Tabs importam `radix-ui` direto) e em `pages/pipeline/ui.tsx` (gráfico sobre
 * `recharts` direto, sem o `ChartContainer` genérico do pacote — aqui so o que estas 4
 * telas consomem). `LineChart`/`BarChart`/`PieChart` são portas diretas dos primitivos do
 * pacote; `MetricBarChart`/`MetricLineChart`/`DistributionPieChart`/`PipelineFunnelChart`
 * são os wrappers de domínio que as telas de fato importam.
 *
 * `PipelineFunnelChart` é a única exceção de mecânica: o original (`FunnelChart.tsx` do
 * pacote) anima entrada e hover com `motion/react`, que é dependência do pacote
 * `design-system`, não de `apps/web` (medido: ausente do `package.json` desta app). Nenhuma
 * das 3 chamadas existentes passa prop além de `stages` (ReportsPage.tsx,
 * ManualReportsPanel.tsx, AiAnalysisPage.tsx) — a versão aqui reproduz a MESMA geometria
 * (curva, camadas, gradiente, pílula de percentual) e a MESMA paleta por token, só sem a
 * física de spring: layout em SVG único com `viewBox` fixo (a curva é proporção entre
 * largura/altura do segmento, não depende de medir pixel real) e o esmaecimento no hover
 * troca de opacidade direto, sem animação.
 */

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- assinatura exigida pela declaração original da lib
  interface ColumnMeta<TData, TValue> {
    align?: "left" | "right";
  }
}

/** Moldura padrão de uma página inteira — mesmo valor do `PAGE_FRAME` do pacote compartilhado. */
export const PAGE_FRAME = "flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8";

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

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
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
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

export interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  headingLevel?: 2 | 3 | 4;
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
            {title ? <Heading className="type-card-title text-text">{title}</Heading> : null}
            {description ? (
              <p className="mt-0.5 max-w-[68ch] font-sans type-aux text-text-soft">{description}</p>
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

/** Ficha de KPI local — mesma anatomia do `StatTile` do pacote compartilhado, sem o import. */
export function StatTile({
  label,
  value,
  className = "",
}: {
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col gap-1 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm ${className}`}
    >
      <span className="type-eyebrow text-text-muted">{label}</span>
      <span className="type-kpi text-text max-sm:text-lg">{value}</span>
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
      className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center ${className}`}
    >
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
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

export interface FieldProps {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  className?: string;
  children: ReactNode;
}

/** Campo local — mesma anatomia do `Field` do pacote compartilhado, sem o import. */
export function Field({ label, htmlFor, help, error, className = "", children }: FieldProps) {
  return (
    <div className={`flex max-w-80 flex-col gap-1.5 ${className}`}>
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

/** Campo de texto local — mesma anatomia do `Input` do pacote compartilhado, sem o import. */
export function Input({ error, className = "", ...props }: InputProps) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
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
      className={`rounded-lg border bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent ${
        error ? "border-danger" : "border-border-strong"
      } ${className}`}
      {...props}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  id?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  error?: boolean;
  className?: string;
  "aria-label"?: string;
}

/** Seletor local — mesma anatomia do `Select` do pacote compartilhado, radix-ui direto, sem o import. */
export function Select({
  id,
  value,
  defaultValue,
  onValueChange,
  options,
  placeholder,
  error,
  className = "",
  ...aria
}: SelectProps) {
  return (
    <RadixSelect.Root value={value} defaultValue={defaultValue} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        id={id}
        aria-label={aria["aria-label"]}
        className={`flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent ${
          error ? "border-danger" : "border-border-strong"
        } ${className}`}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon>
          <ChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-lg"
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
                  <CheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function ChevronIcon() {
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

function CheckIcon() {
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

export interface TabItem {
  value: string;
  label: string;
  icon?: ReactNode;
  content: ReactNode;
}

export interface TabsProps {
  items: TabItem[];
  ariaLabel: string;
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}

/**
 * Abas local — mesma anatomia (lista em pílula + conteúdo controlado por `value`/
 * `onValueChange`) do `Tabs` do pacote compartilhado, radix-ui direto, sem o import. A seleção
 * por `value` continua vindo de fora (doc 14 Fase 5, D23) — este componente não decide qual aba
 * abre, só desenha a aba que o chamador já escolheu.
 *
 * Sem a pílula animada (`motion/react`) do componente original: `motion` é dependência do
 * pacote compartilhado, não de `apps/web` — a aba ativa continua distinguível (fundo sólido),
 * só sem a transição de deslizar entre abas.
 */
export function Tabs({ items, ariaLabel, value, onValueChange, className = "" }: TabsProps) {
  return (
    <RadixTabs.Root value={value} onValueChange={onValueChange} className={className}>
      <RadixTabs.List
        aria-label={ariaLabel}
        className="flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-mist p-1"
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className="relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 type-button-sm text-text-soft [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0 hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-contrast"
          >
            <span className="relative z-10 flex items-center gap-1.5">
              <span aria-hidden="true">{item.icon}</span>
              <span>{item.label}</span>
            </span>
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
 * Tabela local — reimplementação do `DataTable` do pacote compartilhado sobre
 * `@tanstack/react-table` direto, mesma técnica de `OpportunityTable`/`LeadTable` em
 * `OpportunitiesPage.tsx`/`LeadsPage.tsx` (Fase 2-B/3). Sem `selectable` — nenhuma das tabelas
 * deste lote usa seleção de linha (a seleção em lote de "Qualidade dos dados" é feita com
 * `<input type="checkbox">` próprio, fora da tabela).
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
                      className={`h-9 whitespace-nowrap border-b border-border px-2.5 type-th text-text-muted ${align === "right" ? "text-right" : "text-left"}`}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          className={`-my-2 inline-flex h-9 items-center gap-1 font-mono text-text-muted hover:text-text ${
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
                        {celula(cell)}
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

/*
 * ─── Gráficos ────────────────────────────────────────────────────────────────
 *
 * Ordem de consumo da paleta de série (`--chart-1..6`) por `BarChart`/`LineChart` — mesma
 * ordem de `foundations/seriesColors.ts` do pacote: o par azul/roxo (`--chart-1`/`--chart-2`)
 * só se encontra na 4ª série, por não ter contraste suficiente sob deuteranopia.
 */
const SERIES_COLOR_ORDER = [
  "var(--chart-1)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-2)",
  "var(--chart-6)",
  "var(--chart-3)",
];

function corDaSerie(index: number): string {
  return SERIES_COLOR_ORDER[index % SERIES_COLOR_ORDER.length]!;
}

/**
 * Ordem de consumo da paleta por POSIÇÃO (1,2,3…), cíclica — usada por pizza e funil, que não
 * têm o problema de contraste série-a-série do par azul/roxo (cada fatia/estágio já carrega
 * rótulo e valor próprios, a cor reforça identidade, não a carrega). Mesma separação do
 * pacote compartilhado (`DISTRIBUTION_COLORS` em `PieChart.tsx`, `PIPELINE_FUNNEL_COLORS` em
 * `FunnelChart.tsx` — valores idênticos, mantidos como constantes independentes lá por este
 * motivo documentado).
 */
const CHART_COLOR_CYCLE = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

function defaultFormatValue(value: number): string {
  return value.toLocaleString("pt-BR");
}

function defaultFormatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

interface TooltipPayloadItem {
  name?: string;
  value?: number | string;
  color?: string;
}

/** Tooltip local — mesma anatomia do `ChartTooltipContent` do pacote, sem o import. */
function GraficoTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  formatValue: (value: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="grid min-w-[8rem] gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans type-aux shadow-sm">
      {label !== undefined ? <div className="font-medium text-text">{label}</div> : null}
      <div className="grid gap-1.5">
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
    </div>
  );
}

/** Legenda local — mesma anatomia do `ChartLegendContent` do pacote, sem o import. */
function GraficoLegenda({ payload }: { payload?: { value?: string; color?: string }[] }) {
  if (!payload || payload.length === 0) return null;
  return (
    <div className="flex items-center justify-center gap-4 pt-3 font-sans type-aux text-text-muted">
      {payload.map((item, index) => (
        <div key={index} className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: item.color }}
          />
          {item.value}
        </div>
      ))}
    </div>
  );
}

/** Largura do eixo Y para caber o maior rótulo numérico — porta de `larguraDoEixoY`. */
function larguraDoEixoY(
  data: Record<string, string | number>[],
  seriesKeys: string[],
  formatValue: (value: number) => string,
): number {
  const valores = data.flatMap((d) => seriesKeys.map((k) => Number(d[k] ?? 0)));
  const maior = valores.length > 0 ? Math.max(...valores) : 0;
  if (!Number.isFinite(maior)) return 56;
  const caracteres = Math.max(formatValue(maior).length, formatValue(maior * 1.25).length);
  return Math.max(56, Math.ceil(caracteres * 6.6) + 12);
}

export interface BarChartSeries {
  key: string;
  label: string;
}

export interface BarChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

/**
 * Gráfico de barras — porta direta de `BarChart.tsx` do pacote (`recharts` +
 * `ResponsiveContainer`, sem o `ChartContainer` genérico), mesma técnica já usada em
 * `pages/pipeline/ui.tsx`. Só o formato em colunas: nenhuma tela deste lote usa barra
 * deitada, `colorOf` ou `threshold` (exclusivos do Pipeline em risco).
 */
function BarChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
}: {
  data: BarChartDatum[];
  series: BarChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  if (data.length === 0 || series.length === 0) return null;

  const moldura = "[&_.recharts-cartesian-axis-tick_text]:fill-text-muted";

  return (
    <div
      className={`aspect-[2/1] max-h-[22.5rem] min-h-[12.5rem] w-full ${moldura} ${className ?? ""}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <RechartsBarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="category" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            tickFormatter={(value: number) => formatValue(value)}
            width={larguraDoEixoY(
              data,
              series.map((s) => s.key),
              formatValue,
            )}
          />
          <Tooltip content={<GraficoTooltip formatValue={formatValue} />} />
          {series.length > 1 ? <Legend content={<GraficoLegenda />} /> : null}
          {series.map((s, index) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={corDaSerie(index)}
              radius={[4, 4, 0, 0]}
              maxBarSize={72}
            />
          ))}
        </RechartsBarChart>
      </ResponsiveContainer>
    </div>
  );
}

export interface MetricSlice {
  key: string;
  label: string;
  value: number;
}

export interface MetricSeries {
  key: string;
  label: string;
  points: { x: string; y: number }[];
}

/**
 * Gráfico de barras de domínio — porta de `MetricBarChart` do pacote: série única a partir de
 * `slices` (ex. win rate por vendedor) ou múltiplas séries agrupadas por categoria a partir
 * de `series`, mesma forma de dado que `ReportDataDto`/os blocos da Análise de IA já devolvem.
 */
export function MetricBarChart({
  slices,
  series,
  formatValue,
  className,
}: {
  slices?: MetricSlice[];
  series?: MetricSeries[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  if (slices && slices.length > 0) {
    const data: BarChartDatum[] = slices.map((s) => ({ category: s.label, value: s.value }));
    return (
      <BarChart
        data={data}
        series={[{ key: "value", label: "Valor" }]}
        formatValue={formatValue}
        className={className}
      />
    );
  }
  if (series && series.length > 0) {
    const categories = series[0]!.points.map((p) => p.x);
    const data: BarChartDatum[] = categories.map((category, index) => {
      const datum: BarChartDatum = { category };
      for (const s of series) datum[s.key] = s.points[index]?.y ?? 0;
      return datum;
    });
    return (
      <BarChart
        data={data}
        series={series.map((s) => ({ key: s.key, label: s.label }))}
        formatValue={formatValue}
        className={className}
      />
    );
  }
  return null;
}

export interface LineChartSeries {
  key: string;
  label: string;
}

export interface LineChartDatum {
  category: string;
  [seriesKey: string]: string | number;
}

/**
 * Gráfico de linhas — porta direta de `LineChart.tsx` do pacote, mesma técnica do `BarChart`
 * acima. Uma ou mais séries plotadas sobre o mesmo eixo categórico (mês/trimestre/ano).
 */
export function LineChart({
  data,
  series,
  formatValue = defaultFormatValue,
  className,
}: {
  data: LineChartDatum[];
  series: LineChartSeries[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  if (data.length === 0 || series.length === 0) return null;

  const moldura = "[&_.recharts-cartesian-axis-tick_text]:fill-text-muted";

  return (
    <div
      className={`aspect-[2/1] max-h-[22.5rem] min-h-[12.5rem] w-full ${moldura} ${className ?? ""}`}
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
            width={56}
          />
          <Tooltip content={<GraficoTooltip formatValue={formatValue} />} />
          {series.length > 1 ? <Legend content={<GraficoLegenda />} /> : null}
          {series.map((s, index) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={corDaSerie(index)}
              strokeWidth={2}
              dot={{ r: 3 }}
            />
          ))}
        </RechartsLineChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Gráfico de linhas de domínio — porta de `MetricLineChart` do pacote: mesma forma de dado
 * (`series: {key,label,points:{x,y}[]}[]`) já devolvida por `ReportDataDto`/blocos da Análise
 * de IA, sem transformação extra na tela.
 */
export function MetricLineChart({
  series,
  formatValue,
  className,
}: {
  series: MetricSeries[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  if (!series || series.length === 0) return null;
  const categories = series[0]!.points.map((p) => p.x);
  const data: LineChartDatum[] = categories.map((category, index) => {
    const datum: LineChartDatum = { category };
    for (const s of series) datum[s.key] = s.points[index]?.y ?? 0;
    return datum;
  });
  return (
    <LineChart
      data={data}
      series={series.map((s) => ({ key: s.key, label: s.label }))}
      formatValue={formatValue}
      className={className}
    />
  );
}

export interface DistributionSlice {
  key: string;
  label: string;
  value: number;
}

/**
 * Pizza "pinwheel" — porta direta de `PieChart.tsx`/`DistributionPieChart` do pacote. Cada
 * fatia é um `<Pie>` independente com raio interno fixo e raio externo crescente por posição
 * na ordem ascendente de valor (mecânica real do componente original, não é uma pizza comum).
 * Legenda própria em divs (não a auto-detecção do `Legend` do recharts): com N `<Pie>` de 1
 * fatia cada, a heurística nativa não resolve os rótulos corretamente — mesmo achado já
 * registrado no pacote.
 */
export function DistributionPieChart({
  slices,
  formatValue = defaultFormatBRL,
  className,
}: {
  slices: DistributionSlice[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  const total = slices.reduce((sum, d) => sum + d.value, 0);
  if (slices.length === 0 || total <= 0) return null;

  const data = slices.map((slice, index) => ({
    ...slice,
    color: CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]!,
  }));

  // Ordem ascendente por valor (a menor fatia primeiro): é essa ordem que dirige o raio
  // externo crescente. `slice()` antes de `sort()` para não mutar o array recebido via prop.
  const ordenadas = data.slice().sort((a, b) => a.value - b.value);
  const innerRadius = 30;
  const baseRadius = 50;
  const sizeIncrement = 10;

  // Soma de prefixo pura (sem acumulador mutável durante o render): cada fatia começa onde a
  // anterior terminou, e o próprio array acumula o resultado em vez de uma variável reatribuída.
  const arcos = ordenadas.reduce<
    Array<{
      slice: (typeof ordenadas)[number];
      index: number;
      startAngle: number;
      endAngle: number;
    }>
  >((acc, slice, index) => {
    const startAngle = index === 0 ? 0 : acc[index - 1]!.endAngle;
    const endAngle = startAngle + (slice.value / total) * 360;
    return [...acc, { slice, index, startAngle, endAngle }];
  }, []);

  return (
    <div className={`flex flex-col items-center gap-2 ${className ?? ""}`}>
      {/* Defeito medido (dono, 13/10, mesma causa do Meu Dia): `aspect-square w-full` dentro
         de um flex `items-center` (cross-axis "hug", não "stretch") deixava o pai do
         `ResponsiveContainer` medindo 0×0 — o gráfico cortava ou sumia. `width`/`height`
         explícitos em px (260, igual ao `max-w/max-h` anterior) tiram essa dependência de
         percentual/aspect-ratio computado: o pai passa a ter altura > 0 garantida pelo
         próprio número fixo, sem depender de nenhum ancestral. */}
      <div className="shrink-0 [&_.recharts-text]:fill-surface" style={{ width: 260, height: 260 }}>
        <ResponsiveContainer width="100%" height="100%">
          <RechartsPieChart>
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const slice = payload[0]?.payload as DistributionSlice | undefined;
                return (
                  <div className="flex min-w-[8rem] items-center justify-between gap-3 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-sans type-aux shadow-sm">
                    <span className="text-text-muted">{slice?.label}</span>
                    <span className="font-mono font-medium text-text tabular-nums">
                      {formatValue(Number(slice?.value ?? 0))}
                    </span>
                  </div>
                );
              }}
            />
            {arcos.map(({ slice, index, startAngle, endAngle }) => (
              <Pie
                key={slice.key}
                data={[slice]}
                nameKey="label"
                dataKey="value"
                innerRadius={innerRadius}
                outerRadius={baseRadius + index * sizeIncrement}
                cornerRadius={4}
                startAngle={startAngle}
                endAngle={endAngle}
              >
                <Cell fill={slice.color} />
                <LabelList
                  dataKey="value"
                  stroke="none"
                  fontSize={10}
                  fontWeight={500}
                  fill="currentColor"
                  formatter={() => `${Math.round((slice.value / total) * 100)}%`}
                />
              </Pie>
            ))}
          </RechartsPieChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {data.map((d) => (
          <span
            key={d.key}
            className="flex items-center gap-1.5 font-sans type-aux text-text-muted"
          >
            <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: d.color }} />
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export interface PipelineFunnelStage {
  key: string;
  label: string;
  /** Valor em R$ — dirige a largura/percentual do funil. */
  value: number;
}

const FUNNEL_GAP_PCT = 1.2;

/** Curva do segmento do funil — mesma proporção (0.44×escala) de `hSegmentPath` no pacote. */
function caminhoDoSegmento(
  normStart: number,
  normEnd: number,
  segW: number,
  alturaRef: number,
): string {
  const my = alturaRef / 2;
  const h0 = normStart * alturaRef * 0.44;
  const h1 = normEnd * alturaRef * 0.44;
  const cx0 = segW * 0.55;
  const topo = `M 0 ${my - h0} C ${cx0} ${my - h0}, ${segW - cx0} ${my - h1}, ${segW} ${my - h1}`;
  const base = `L ${segW} ${my + h1} C ${segW - cx0} ${my + h1}, ${cx0} ${my + h0}, 0 ${my + h0}`;
  return `${topo} ${base} Z`;
}

/**
 * Funil de conversão — porta de `PipelineFunnelChart`/`FunnelChart.tsx` do pacote, SEM a
 * animação de entrada e de hover em `motion/react` (dependência do pacote, não de `apps/web`
 * — ver nota no topo do arquivo). Geometria idêntica (curva, 3 camadas, gradiente por
 * estágio, pílula de percentual), layout num único `<svg>` com `viewBox` fixo: a curva é uma
 * proporção entre largura e altura do segmento, não depende de medir pixel real do container
 * (o `ResizeObserver` do original existe só para alimentar essa medida). O esmaecimento no
 * hover troca de opacidade direto via estado do React, sem `spring`.
 */
export function PipelineFunnelChart({
  stages,
  formatValue = defaultFormatBRL,
  className,
}: {
  stages: PipelineFunnelStage[];
  formatValue?: (value: number) => string;
  className?: string;
}) {
  const gradientBaseId = useId();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (stages.length === 0) return null;

  const REF_W = 1000;
  const REF_H = 100;
  const n = stages.length;
  const max = Math.max(...stages.map((s) => s.value)) || 1;
  const norms = stages.map((s) => s.value / max);
  const totalGap = FUNNEL_GAP_PCT * (n - 1);
  const segW = (REF_W - totalGap) / n;
  const layers = [0.65, 0.825, 1];

  return (
    // Celular (390 px): o desenho não cabe com 5+ etapas (HML58 D9) e a rolagem de lado escondia
    // metade delas. Ali o funil vira uma lista, com todas as etapas e os nomes à vista.
    <div className="w-full overflow-x-auto" data-testid="funil-rolagem">
      <ul className="flex flex-col gap-2 sm:hidden" data-testid="funil-em-lista">
        {stages.map((stage, index) => (
          <li key={stage.key} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 font-sans text-xs text-text">{stage.label}</span>
              <span className="whitespace-nowrap font-sans text-xs font-semibold text-text">
                {formatValue(stage.value)}
              </span>
            </div>
            <div
              aria-hidden="true"
              className="h-2 rounded-full"
              style={{
                width: `${Math.max(2, ((stage.value || 0) / max) * 100)}%`,
                background: CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length],
              }}
            />
          </li>
        ))}
      </ul>
      <div
        className={`relative w-full min-w-[40rem] select-none max-sm:hidden ${className ?? ""}`}
        style={{ aspectRatio: "10 / 1", minHeight: "5.5rem" }}
      >
        <svg
          aria-hidden="true"
          className="absolute inset-0 h-full w-full overflow-visible"
          preserveAspectRatio="none"
          viewBox={`0 0 ${REF_W} ${REF_H}`}
        >
          <defs>
            {stages.map((stage, index) => {
              const from = CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]!;
              const to = CHART_COLOR_CYCLE[(index + 1) % CHART_COLOR_CYCLE.length]!;
              return (
                <linearGradient
                  key={stage.key}
                  id={`${gradientBaseId}-${index}`}
                  x1="0"
                  x2="1"
                  y1="0"
                  y2="0"
                >
                  <stop offset="0%" stopColor={from} />
                  <stop offset="100%" stopColor={to} />
                </linearGradient>
              );
            })}
          </defs>
          {stages.map((stage, index) => {
            const normStart = norms[index] ?? 0;
            const normEnd = norms[Math.min(index + 1, n - 1)] ?? 0;
            const x = (segW + FUNNEL_GAP_PCT) * index;
            const dimmed = hoveredIndex !== null && hoveredIndex !== index;
            return (
              <g key={stage.key} transform={`translate(${x}, 0)`} opacity={dimmed ? 0.4 : 1}>
                {layers.map((escala, camada) => (
                  <path
                    key={camada}
                    d={caminhoDoSegmento(normStart, normEnd, segW, REF_H * escala)}
                    transform={`translate(0, ${(REF_H * (1 - escala)) / 2})`}
                    fill={
                      camada === layers.length - 1
                        ? `url(#${gradientBaseId}-${index})`
                        : CHART_COLOR_CYCLE[index % CHART_COLOR_CYCLE.length]
                    }
                    opacity={0.18 + (camada / (layers.length - 1)) * 0.65}
                  />
                ))}
              </g>
            );
          })}
        </svg>
        <div className="absolute inset-0 flex" style={{ gap: `${FUNNEL_GAP_PCT}%` }}>
          {stages.map((stage, index) => {
            const pct = Math.round((stage.value / max) * 100);
            const resumo = `${formatValue(stage.value)} · ${pct}% · ${stage.label}`;
            return (
              <div
                key={stage.key}
                className="flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center"
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{ opacity: hoveredIndex !== null && hoveredIndex !== index ? 0.4 : 1 }}
                title={resumo}
                aria-label={resumo}
              >
                <span className="flex h-[max(16%,1.5rem)] w-full items-end justify-center truncate">
                  <span className="truncate rounded bg-surface px-1.5 font-sans text-xs font-semibold text-text shadow-sm">
                    {formatValue(stage.value)}
                  </span>
                </span>
                <span className="rounded-full bg-text px-3 py-1 font-sans text-xs font-bold text-surface shadow-sm">
                  {pct}%
                </span>
                {/* Defeito medido (dono, 13/10): o nome da etapa ficava em texto solto
                 (`text-text-muted`) direto sobre a faixa colorida do gradiente — contraste
                 insuficiente com qualquer cor de segmento por baixo. Chip opaco (`bg-surface`)
                 garante AA independente da cor; tipografia do censo (`type-eyebrow` no lugar
                 de `text-xs` cru). */}
                <span className="hidden w-full justify-center truncate text-center sm:flex sm:h-[max(16%,1.25rem)] sm:items-start">
                  <span className="truncate rounded bg-surface px-1.5 py-0.5 font-sans type-eyebrow text-text-muted shadow-sm">
                    {stage.label}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
