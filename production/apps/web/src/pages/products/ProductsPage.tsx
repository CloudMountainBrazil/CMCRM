import { celula } from "../../shared/celula.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useMemo, useState } from "react";
import type { ColumnDef, SortingState } from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { Badge, Select, type BadgeVariant } from "./ui.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { CreateProductDialog } from "./CreateProductDialog.js";
import { EditProductDialog } from "./EditProductDialog.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { cartoes, rotuloDoCartao } from "../../shared/cartoes.js";

const STATUS_VARIANT: Record<ProductDto["status"], BadgeVariant> = {
  ativo: "success",
  inativo: "inactive",
};
const STATUS_LABEL: Record<ProductDto["status"], string> = { ativo: "Ativo", inativo: "Inativo" };
const ALL_FILTER = "todas";
const EMPTY_PRODUCTS: ProductDto[] = [];

export function productReferencePriceNumber(product: Pick<ProductDto, "referencePrice">): number {
  const parsed = Number(product.referencePrice);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Catalogo de produtos real (Fase 8, doc 10 S3, modulo produtos) — evolucao real do prototipo.
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote design-system — mesma tecnica de OpportunitiesPage.tsx (Fase 2-B).
 * Badge/Select ficam locais em ./ui.js; a tabela e o estado vazio reimplementam
 * DataTable/EmptyState do pacote, igual a OpportunityTable ja fez para Oportunidades.
 */
export function ProductsPage() {
  const [categoryFilter, setCategoryFilter] = useState(ALL_FILTER);

  const productsQuery = useAsyncData<ProductDto[]>(listProducts, []);
  const products = productsQuery.data ?? EMPTY_PRODUCTS;
  const loading = productsQuery.loading;

  function refetch() {
    productsQuery.refetch();
  }

  const categoryOptions = useMemo(
    () =>
      Array.from(
        new Set(
          products
            .map((product) => product.category)
            .filter((category): category is string => Boolean(category)),
        ),
      ).sort(),
    [products],
  );
  const filteredProducts = products.filter(
    (product) => categoryFilter === ALL_FILTER || product.category === categoryFilter,
  );

  const columns: ColumnDef<ProductDto>[] = [
    {
      id: "codigo",
      header: "Código",
      accessorFn: (product) => product.code,
      cell: ({ getValue }) => (
        <span className=" type-meta text-text-muted">{getValue<string>()}</span>
      ),
    },
    {
      id: "nome",
      header: "Produto",
      accessorFn: (product) => product.name,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.name}</span>
          {row.original.description ? (
            <span className="type-aux text-text-muted">{row.original.description}</span>
          ) : null}
        </div>
      ),
    },
    { id: "categoria", header: "Categoria", accessorFn: (product) => product.category ?? "—" },
    { id: "unidade", header: "Unidade", accessorFn: (product) => product.unit },
    {
      id: "preco",
      header: "Preço de referência",
      accessorFn: (product) => productReferencePriceNumber(product),
      meta: { align: "right" },
      cell: ({ row }) => (
        <span>{formatCurrencyExactBRL(productReferencePriceNumber(row.original))}</span>
      ),
    },
    {
      id: "status",
      header: "Situação",
      accessorFn: (product) => product.status,
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {STATUS_LABEL[row.original.status]}
        </Badge>
      ),
    },
    {
      id: "acoes",
      header: "",
      cell: ({ row }) => (
        <EditProductDialog product={row.original} onSaved={refetch} onDeleted={refetch} />
      ),
    },
  ];

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mt-0.5 font-sans text-xs text-text-soft">
            {loading
              ? "Carregando…"
              : `${products.length} ${products.length === 1 ? "produto" : "produtos"}`}
          </p>
        </div>
        <CreateProductDialog onCreated={refetch} />
      </div>

      {!loading && products.length > 0 ? (
        <div className="barra-de-filtros flex flex-wrap items-center gap-2">
          <Select
            aria-label="Filtrar por categoria"
            value={categoryFilter}
            onValueChange={setCategoryFilter}
            options={[
              { value: ALL_FILTER, label: "Categoria: todas" },
              ...categoryOptions.map((category) => ({ value: category, label: category })),
            ]}
            className="w-52"
          />
          {categoryFilter !== ALL_FILTER ? (
            <button
              type="button"
              onClick={() => setCategoryFilter(ALL_FILTER)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100"
            >
              Limpar filtros
            </button>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <div className="flex max-w-[420px] flex-col gap-2.5">
            <div className="skeleton-line" style={{ width: "30%" }} />
            <div className="skeleton-line" style={{ width: "70%" }} />
            <div className="skeleton-line" style={{ width: "50%" }} />
          </div>
        </div>
      ) : productsQuery.error ? (
        <InlineError
          message={mensagemDeCarregamento(productsQuery.error, "os produtos")}
          variant="banner"
        />
      ) : products.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="type-card-title text-text">Nenhum produto cadastrado ainda</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Crie o primeiro item do catálogo para poder usá-lo em propostas.
          </p>
        </div>
      ) : (
        <ProductTable columns={columns} rows={filteredProducts} />
      )}
    </div>
  );
}

/**
 * Reimplementacao local da tabela do pacote compartilhado (DataTable.tsx), Fase 3 — mesma
 * tecnica ja usada por OpportunityTable em OpportunitiesPage.tsx (Fase 2-B): ordenacao por
 * coluna e paginacao (pageSize 20, igual ao que a pagina ja passava), sem selectable/
 * Checkbox — esta tabela nunca usou selecao de linha, e sem onRowClick — a acao de cada
 * linha e o botao Editar na propria coluna, nao a linha inteira.
 */
function ProductTable({ columns, rows }: { columns: ColumnDef<ProductDto>[]; rows: ProductDto[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    getRowId: (product) => product.id,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  });

  const tableRows = table.getRowModel().rows;
  const { pageIndex, pageSize: currentPageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const firstRow = total === 0 ? 0 : pageIndex * currentPageSize + 1;
  const lastRow = Math.min(total, (pageIndex + 1) * currentPageSize);

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        <table className={`w-full border-collapse font-sans text-xs ${cartoes.bloco}`}>
          <caption className="sr-only">Produtos</caption>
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
            {tableRows.length === 0 ? (
              <tr className={cartoes.bloco}>
                <td
                  colSpan={columns.length}
                  className={`${cartoes.bloco} px-2.5 py-6 text-center text-text-muted`}
                >
                  Nenhum registro encontrado.
                </td>
              </tr>
            ) : (
              tableRows.map((row) => (
                <tr
                  key={row.id}
                  className={`${cartoes.linha} border-b border-border last:border-b-0 hover:bg-mist`}
                >
                  {row.getVisibleCells().map((cell) => {
                    const align = cell.column.columnDef.meta?.align;
                    return (
                      <td
                        key={cell.id}
                        data-rotulo={rotuloDoCartao(cell.column, "nome")}
                        className={`h-9 px-2.5 text-text ${cartoes.celula} ${align === "right" ? "text-right tabular-nums max-md:text-left" : ""}`}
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
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Anterior
            </button>
            <button
              type="button"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              Próxima
            </button>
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
