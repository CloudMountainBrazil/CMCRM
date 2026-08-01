import { useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, Button, DataTable, EmptyState, FilterBar, Select, SkeletonStack } from "design-system";
import type { Product, ProductStatus } from "mock-data";
import { formatCurrencyBRL } from "../today/format";
import { useCompaniesData } from "../companies/useCompaniesData";

const ALL_FILTER = "todos";
const STATUS_VARIANT: Record<ProductStatus, BadgeVariant> = { ativo: "success", descontinuado: "inactive" };
const STATUS_LABEL: Record<ProductStatus, string> = { ativo: "Ativo", descontinuado: "Descontinuado" };

/**
 * Produtos (Fase 13, doc 05 §5, doc 01 §7.12, doc 08 item 68). Biblioteca
 * inicial modelada do zero (nenhum `Product` existia antes desta fase),
 * mas com lastro real: os 6 itens (`fixtures/products.ts`) derivam
 * diretamente das oportunidades/lead reais já existentes desde a Fase 3
 * (Expansão Data Center, Renovação CFTV, backbone da Orion, climatização do
 * lead de WhatsApp, diagnóstico da Serra Azul, suporte anual da Atlas
 * Serviços) — não um catálogo genérico inventado. Sem CPQ completo (doc 01
 * descarta isso explicitamente): só a lista, sem edição/criação.
 */
export function ProductsPage() {
  const data = useCompaniesData();
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState(ALL_FILTER);

  const categoryOptions = Array.from(new Set(data.products.map((product) => product.category))).sort();

  const filtered = data.products.filter((product) => {
    const matchesSearch =
      searchQuery.trim().length === 0 ||
      product.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      product.code.toLowerCase().includes(searchQuery.trim().toLowerCase());
    const matchesCategory = categoryFilter === ALL_FILTER || product.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  const filtersActive = searchQuery.trim().length > 0 || categoryFilter !== ALL_FILTER;
  function clearFilters() {
    setSearchQuery("");
    setCategoryFilter(ALL_FILTER);
  }

  const columns: ColumnDef<Product>[] = [
    { id: "codigo", header: "Código", accessorFn: (product) => product.code, cell: ({ getValue }) => <span className="font-mono text-[11px] text-text-muted">{getValue<string>()}</span> },
    {
      id: "nome",
      header: "Produto",
      accessorFn: (product) => product.name,
      cell: ({ row }) => (
        <div className="flex flex-col">
          <span className="font-semibold text-text">{row.original.name}</span>
          {row.original.description ? <span className="text-[11px] text-text-muted">{row.original.description}</span> : null}
        </div>
      ),
    },
    { id: "categoria", header: "Categoria", accessorFn: (product) => product.category },
    { id: "unidade", header: "Unidade", accessorFn: (product) => product.unit },
    {
      id: "preco",
      header: "Preço de referência",
      accessorFn: (product) => product.referencePrice,
      meta: { align: "right" },
      cell: ({ getValue }) => <span>{formatCurrencyBRL(getValue<number>())}</span>,
    },
    {
      id: "status",
      header: "Situação",
      accessorFn: (product) => product.status,
      cell: ({ row }) => <Badge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</Badge>,
    },
  ];

  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Produtos</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          {data.loading ? "Carregando…" : `${data.products.length} ${data.products.length === 1 ? "produto" : "produtos"}`}
        </p>
      </div>

      {data.loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : (
        <>
          <FilterBar searchValue={searchQuery} onSearchChange={setSearchQuery} searchPlaceholder="Buscar produto ou código…" searchLabel="Buscar produtos">
            <Select
              aria-label="Filtrar por categoria"
              value={categoryFilter}
              onValueChange={setCategoryFilter}
              options={[{ value: ALL_FILTER, label: "Categoria: todas" }, ...categoryOptions.map((category) => ({ value: category, label: category }))]}
              className="w-56"
            />
            {filtersActive ? (
              <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={clearFilters}>
                Limpar filtros
              </Button>
            ) : null}
          </FilterBar>

          {filtered.length === 0 ? (
            <EmptyState
              title="Nenhum resultado para os filtros aplicados"
              description="Ajuste os filtros ou limpe-os para ver todos os produtos."
              action={
                <Button variant="secondary" onClick={clearFilters}>
                  Limpar filtros
                </Button>
              }
            />
          ) : (
            <DataTable columns={columns} data={filtered} getRowId={(product) => product.id} caption="Produtos" />
          )}
        </>
      )}
    </div>
  );
}
