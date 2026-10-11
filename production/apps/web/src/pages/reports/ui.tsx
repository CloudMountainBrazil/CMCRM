import {
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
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

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md) — peças locais do lote
 * Inteligência, reaproveitadas por `ReportsPage.tsx`, `ManualReportsPanel.tsx` e
 * `ValueAccuracyTab.tsx` (mesma pasta): sem o import do pacote compartilhado, mesma técnica já
 * usada em `OpportunitiesPage.tsx`/`LeadsPage.tsx` (Select/Tabs importam `radix-ui` direto,
 * como `InfoPopover.tsx` já fazia). Os 3 gráficos (`DistributionPieChart`/`LineChart`/
 * `PipelineFunnelChart`/`MetricBarChart`) continuam vindo do pacote — ver nota em
 * `ReportsPage.tsx`.
 */

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- assinatura exigida pela declaração original da lib
  interface ColumnMeta<TData, TValue> {
    align?: "left" | "right";
  }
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

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-semibold ${badgeToneClasses[variant]}`}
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
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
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
      <span className="font-sans text-[10.5px] font-medium text-text-muted">{label}</span>
      <span className="font-sans text-lg font-semibold text-text">{value}</span>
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
      <label htmlFor={htmlFor} className="font-sans text-xs font-medium text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans text-[11px] ${error ? "text-danger" : "text-text-muted"}`}>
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
      className={`h-[38px] rounded-lg border bg-surface px-2.5 font-sans text-sm text-text focus:border-accent ${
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
        className={`flex h-[38px] w-full items-center justify-between gap-2 rounded-lg border bg-surface px-2.5 font-sans text-sm text-text data-[placeholder]:text-text-muted focus:border-accent ${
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
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-sm text-text shadow-lg"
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
            className="relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 font-sans text-xs font-medium text-text-soft [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0 hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-contrast"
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
          className="pt-4 font-sans text-xs text-text"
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
                      className={`h-9 whitespace-nowrap border-b border-border px-2.5 text-[11px] font-mono font-semibold uppercase tracking-[0.05em] text-text-muted ${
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
        <div className="flex items-center justify-between font-sans text-[11px] text-text-muted">
          <span>
            {firstRow}–{lastRow} de {total}
          </span>
          <div className="flex gap-1.5">
            <Button
              variant="secondary"
              className="h-7 px-2.5 text-xs"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Anterior
            </Button>
            <Button
              variant="secondary"
              className="h-7 px-2.5 text-xs"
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
