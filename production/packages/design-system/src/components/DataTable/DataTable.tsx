import { useState } from "react";
import type { ColumnDef, RowSelectionState, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { cx } from "../../utils/cx";
import { Button } from "../Button/Button";
import { Checkbox } from "../Checkbox/Checkbox";

/*
 * Alinhamento de coluna via module augmentation do TanStack (padrão da
 * própria lib para metadados tipados de coluna) — evita hardcodar largura ou
 * duplicar `cell` só para alinhar números à direita (design-system-v1.html
 * `th.num, td.num`).
 */
declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- assinatura exigida pela declaração original da lib
  interface ColumnMeta<TData, TValue> {
    align?: "left" | "right";
  }
}

export interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  onRowClick?: (row: TData) => void;
  selectable?: boolean;
  onSelectionChange?: (selectedRows: TData[]) => void;
  pageSize?: number;
  emptyMessage?: string;
  caption?: string;
  className?: string;
}

const SELECT_COLUMN_ID = "__select";

export function DataTable<TData>({
  columns,
  data,
  getRowId,
  onRowClick,
  selectable = false,
  onSelectionChange,
  pageSize = 10,
  emptyMessage = "Nenhum registro encontrado.",
  caption,
  className,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const allColumns: ColumnDef<TData>[] = selectable
    ? [
        {
          id: SELECT_COLUMN_ID,
          size: 32,
          header: ({ table }) => (
            <Checkbox
              aria-label="Selecionar todas as linhas"
              checked={table.getIsAllRowsSelected()}
              ref={(el) => {
                if (el)
                  el.indeterminate = table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected();
              }}
              onChange={table.getToggleAllRowsSelectedHandler()}
              onClick={(event) => event.stopPropagation()}
            />
          ),
          cell: ({ row }) => (
            <Checkbox
              aria-label={`Selecionar linha ${row.index + 1}`}
              checked={row.getIsSelected()}
              onChange={row.getToggleSelectedHandler()}
              onClick={(event) => event.stopPropagation()}
            />
          ),
        },
        ...columns,
      ]
    : columns;

  const table = useReactTable({
    data,
    columns: allColumns,
    state: { sorting, rowSelection },
    getRowId,
    enableRowSelection: selectable,
    onSortingChange: setSorting,
    onRowSelectionChange: (updater) => {
      setRowSelection((old) => {
        const next = typeof updater === "function" ? updater(old) : updater;
        if (onSelectionChange) {
          const selectedRows = table
            .getCoreRowModel()
            .flatRows.filter((row) => next[row.id])
            .map((row) => row.original);
          onSelectionChange(selectedRows);
        }
        return next;
      });
    },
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
    <div className={cx("flex flex-col gap-2.5", className)}>
      <div className="overflow-x-auto rounded-ds border border-border bg-surface">
        <table className="w-full border-collapse font-sans text-xs">
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = header.column.columnDef.meta?.align;
                  const sortState = header.column.getIsSorted();
                  /*
                   * doc 19 Fase 7: coluna SEM rótulo não é ordenável.
                   *
                   * Quatro tabelas do produto declaram uma coluna de ações com `header: ""`
                   * (Tarefas, Produtos e duas de Relatórios). Como o TanStack liga a ordenação
                   * por padrão, cada uma nascia com um botão de ordenar vazio — sem texto,
                   * sem `aria-label`, reprovado pelo axe (`button-name`, critical) e inútil
                   * para quem enxerga, porque ordenar por uma coluna de botões não significa
                   * nada. O contrato passa a ser: quem não tem nome não vira controle.
                   */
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
                      className={cx(
                        "h-9 whitespace-nowrap border-b border-border px-2.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted",
                        align === "right" ? "text-right" : "text-left",
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          /*
                           * doc 19 Fase 7: o alvo de toque é a altura do cabeçalho, não a
                           * altura da palavra. Medido antes: 7 botões de 15px de altura por
                           * lista, abaixo do mínimo de 24px do WCAG 2.5.8 (AA na 2.2). O `-my`
                           * anula o vão que o `h-9` do `<th>` já reservava, para o cabeçalho
                           * não crescer: só o alvo cresce.
                           */
                          className={cx(
                            "-my-2 inline-flex h-9 items-center gap-1 uppercase tracking-wide text-text-muted hover:text-text",
                            align === "right" && "flex-row-reverse",
                          )}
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
                <td colSpan={allColumns.length} className="px-2.5 py-6 text-center text-text-muted">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                // `role="row"` é o padrão implícito de `<tr>` — não sobrescrever para
                // "button" (bug real encontrado na Fase 9, doc 08): a role "cell" dos
                // `<td>` filhos exige um ancestral com role "row" por regra da ARIA
                // ("required context role"); sobrescrever para "button" invalidava essa
                // cadeia e o Chromium deixava de expor os `<td>` com role "cell" —
                // `getByRole("cell", ...)` (Playwright) parava de encontrar as células
                // de forma confiável. `tabIndex`/`onClick`/`onKeyDown` já tornam a linha
                // operável por teclado sem precisar de `role="button"`.
                <tr
                  key={row.id}
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-label={onRowClick ? `Abrir detalhes da linha ${row.index + 1}` : undefined}
                  className={cx(
                    "border-b border-border last:border-b-0 hover:bg-mist",
                    onRowClick &&
                      "cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2",
                  )}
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
                        className={cx(
                          "h-9 px-2.5 text-text",
                          align === "right" && "text-right tabular-nums",
                        )}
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
