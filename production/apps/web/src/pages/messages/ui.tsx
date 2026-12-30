import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";
import { celula } from "../../shared/celula.js";
import { useState, type ReactNode } from "react";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já usada em `pages/tasks/ui.tsx` e
 * `pages/meetings/ui.tsx`. Mensagens é inbox agregada (uma linha por oportunidade com thread
 * ativa) e não reaproveita `pages/communications/ui.tsx` de propósito (ver comentário em
 * `MessagesPage.tsx`) — por isso as peças (`Badge`/`DataTable`/`EmptyState`/`SkeletonStack`)
 * têm porta própria aqui, não um import cruzado entre pastas.
 */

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

export interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
}

/** Estado vazio — porta de `EmptyState.tsx`, sem `action` (a fila de Mensagens nunca passou). */
export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`). */
export function SkeletonStack({ widths }: { widths: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

const SortIcon = ({ direction }: { direction: false | "asc" | "desc" }) => (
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

export interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  onRowClick?: (row: TData) => void;
  pageSize?: number;
  caption?: string;
}

/**
 * Tabela com linha clicável — porta de `DataTable.tsx`, só o subconjunto que Mensagens usa
 * (sem `selectable`/`onSelectionChange`, que esta tela nunca passou — o vazio da fila é
 * tratado antes, pelo `EmptyState` do próprio `MessagesPage`). `onRowClick` abre a
 * oportunidade da thread.
 */
export function DataTable<TData>({
  columns,
  data,
  getRowId,
  onRowClick,
  pageSize = 10,
  caption,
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
    <div className="flex flex-col gap-2.5">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        <table className={`w-full border-collapse font-sans text-xs ${cartoes.bloco}`}>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead className={cartoes.cabecalho}>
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
                          className={`-my-2 inline-flex h-9 items-center gap-1 font-mono text-text-muted hover:text-text ${align === "right" ? "flex-row-reverse" : ""}`}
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
          <tbody className={cartoes.bloco}>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-2.5 py-6 text-center text-text-muted">
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={row.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={onRowClick ? `Abrir detalhes da linha ${row.index + 1}` : undefined}
                  className={`border-b border-border last:border-b-0 hover:bg-mist ${cartoes.linha} ${onRowClick ? "cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2" : ""}`}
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
                        data-rotulo={rotuloDoCartao(cell.column, "oportunidade")}
                        className={`h-9 px-2.5 text-text ${cartoes.celula} ${align === "right" ? "text-right tabular-nums" : ""}`}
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
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Anterior
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Próxima
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
