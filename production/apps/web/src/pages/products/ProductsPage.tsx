import { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, type BadgeVariant, DataTable, EmptyState, SkeletonStack } from "design-system";
import { formatCurrencyBRL } from "../opportunities/format.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { CreateProductDialog } from "./CreateProductDialog.js";
import { EditProductDialog } from "./EditProductDialog.js";

const STATUS_VARIANT: Record<ProductDto["status"], BadgeVariant> = { ativo: "success", inativo: "inactive" };
const STATUS_LABEL: Record<ProductDto["status"], string> = { ativo: "Ativo", inativo: "Inativo" };

export function productReferencePriceNumber(product: Pick<ProductDto, "referencePrice">): number {
  const parsed = Number(product.referencePrice);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Catálogo de produtos real (Fase 8, doc 10 §3, módulo `products`) — evolução real de
 * `ProductsPage.tsx` do protótipo (Gate D, `prototype/apps/web/src/pages/products`): mesma
 * tabela/colunas, agora dado real via `GET /products` e CRUD real ("+ Produto"/editar/
 * remover eram só leitura no protótipo, sem criação/edição — aqui são ações reais).
 */
export function ProductsPage() {
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listProducts().then((data) => {
      if (!cancelled) {
        setProducts(data);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  const columns: ColumnDef<ProductDto>[] = [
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
    { id: "categoria", header: "Categoria", accessorFn: (product) => product.category ?? "—" },
    { id: "unidade", header: "Unidade", accessorFn: (product) => product.unit },
    {
      id: "preco",
      header: "Preço de referência",
      accessorFn: (product) => productReferencePriceNumber(product),
      meta: { align: "right" },
      cell: ({ row }) => <span>{formatCurrencyBRL(productReferencePriceNumber(row.original))}</span>,
    },
    {
      id: "status",
      header: "Situação",
      accessorFn: (product) => product.status,
      cell: ({ row }) => <Badge variant={STATUS_VARIANT[row.original.status]}>{STATUS_LABEL[row.original.status]}</Badge>,
    },
    {
      id: "acoes",
      header: "",
      cell: ({ row }) => <EditProductDialog product={row.original} onSaved={refetch} onDeleted={refetch} />,
    },
  ];

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-text">Produtos</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {loading ? "Carregando…" : `${products.length} ${products.length === 1 ? "produto" : "produtos"}`}
          </p>
        </div>
        <CreateProductDialog onCreated={refetch} />
      </div>

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : products.length === 0 ? (
        <EmptyState title="Nenhum produto cadastrado ainda" description="Crie o primeiro item do catálogo para poder usá-lo em propostas." />
      ) : (
        <DataTable columns={columns} data={products} getRowId={(product) => product.id} pageSize={20} caption="Produtos" />
      )}
    </div>
  );
}
