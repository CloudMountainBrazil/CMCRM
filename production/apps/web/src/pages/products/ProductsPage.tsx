import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  type BadgeVariant,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  Select,
  SkeletonStack,
} from "design-system";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { CreateProductDialog } from "./CreateProductDialog.js";
import { EditProductDialog } from "./EditProductDialog.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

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
 * Catálogo de produtos real (Fase 8, doc 10 §3, módulo `products`) — evolução real de
 * `ProductsPage.tsx` do protótipo (Gate D, `a tela navegável de validação do Gate E/src/pages/products`): mesma
 * tabela/colunas, agora dado real via `GET /products` e CRUD real ("+ Produto"/editar/
 * remover eram só leitura no protótipo, sem criação/edição — aqui são ações reais).
 *
 * doc 12 Fase 5 (auditoria de fidelidade): protótipo tem um filtro "Categoria: todas" que
 * nunca foi portado — adicionado aqui em memória sobre a página já buscada (mesmo padrão já
 * usado para Segmento/Responsável em `CompaniesPage.tsx`, Fase 4 deste plano; não é o filtro
 * de BUSCA por texto que o doc 10 §3 proíbe fazer em memória — `/products` não tem busca por
 * texto no backend hoje, por isso a caixa "Buscar produto ou código…" do protótipo não foi
 * replicada, registrado como gap real na seção 6).
 */
export function ProductsPage() {
  const [categoryFilter, setCategoryFilter] = useState(ALL_FILTER);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar".
   */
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
        <span className="font-mono text-[11px] text-text-muted">{getValue<string>()}</span>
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
            <span className="text-[11px] text-text-muted">{row.original.description}</span>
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
        <span>{formatCurrencyBRL(productReferencePriceNumber(row.original))}</span>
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
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-text">Produtos</h2>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {loading
              ? "Carregando…"
              : `${products.length} ${products.length === 1 ? "produto" : "produtos"}`}
          </p>
        </div>
        <CreateProductDialog onCreated={refetch} />
      </div>

      {!loading && products.length > 0 ? (
        <FilterBar>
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
            <Button
              variant="secondary"
              className="h-8 px-2.5 text-xs"
              onClick={() => setCategoryFilter(ALL_FILTER)}
            >
              Limpar filtros
            </Button>
          ) : null}
        </FilterBar>
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : productsQuery.error ? (
        <InlineError
          message={mensagemDeCarregamento(productsQuery.error, "os produtos")}
          variant="banner"
        />
      ) : products.length === 0 ? (
        <EmptyState
          title="Nenhum produto cadastrado ainda"
          description="Crie o primeiro item do catálogo para poder usá-lo em propostas."
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredProducts}
          getRowId={(product) => product.id}
          pageSize={20}
          caption="Produtos"
        />
      )}
    </div>
  );
}
