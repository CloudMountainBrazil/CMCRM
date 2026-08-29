import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Dialog, EmptyState, Field, Select, SkeletonStack } from "design-system";
import type { SelectOption } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  createCompanyProduct,
  listCompanyProducts,
  removeCompanyProduct,
  updateCompanyProduct,
  type CompanyProductDto,
} from "../../api/company-products.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { formatCurrencyBRL } from "../opportunities/format.js";

interface ItemFormState {
  productId: string;
  quantity: string;
  estimatedPrice: string;
  notes: string;
}

function emptyForm(): ItemFormState {
  return { productId: "", quantity: "1", estimatedPrice: "", notes: "" };
}

function itemToForm(item: CompanyProductDto): ItemFormState {
  return {
    productId: item.productId ?? "",
    quantity: item.quantity,
    estimatedPrice: item.estimatedPrice,
    notes: item.notes ?? "",
  };
}

export interface CompanyProductsPanelProps {
  /** Mesmo padrão de `OpportunityProductsPanel`/`DocumentsPanel`: o pai lê de `useParams` sem `strict`. */
  companyId: string | undefined;
}

/**
 * Aba "Produtos" real da Empresa 360 (F3 do programa CMCRM, prompt da F3) — vínculo produto↔
 * empresa, puro registro/histórico de relacionamento. NUNCA promove a Proposta diretamente
 * (proposta sempre nasce de uma oportunidade — ver `OpportunityProductsPanel`), por isso não
 * tem botão de promoção nem estado "promovido".
 */
export function CompanyProductsPanel({ companyId }: CompanyProductsPanelProps) {
  const [items, setItems] = useState<CompanyProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!companyId) return Promise.resolve();
    return listCompanyProducts(companyId)
      .then((list) => {
        setItems(list);
        setLoadError(null);
      })
      .catch((err) => {
        setLoadError(
          err instanceof ApiError ? err.message : "Não foi possível carregar os produtos.",
        );
      })
      .finally(() => setLoading(false));
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!companyId) return null;
  if (loading) return <SkeletonStack />;
  if (loadError) return <InlineError message={loadError} variant="banner" />;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-sans text-xs font-semibold text-text-soft">
          Produtos vinculados ({items.length})
        </h3>
        <ItemDialog
          companyId={companyId}
          trigger={
            <Button type="button" variant="secondary" className="h-8 px-2.5 text-xs">
              + Produto
            </Button>
          }
          onSaved={load}
        />
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="Nenhum produto vinculado ainda"
          description="Registre produtos do catálogo relacionados a esta empresa — puro histórico, não vira Proposta."
        />
      ) : (
        <div className="flex flex-col gap-2" data-testid="company-products-list">
          {items.map((item) => (
            <ItemRow key={item.id} item={item} companyId={companyId} onChanged={load} />
          ))}
        </div>
      )}
    </div>
  );
}

function ItemRow({
  item,
  companyId,
  onChanged,
}: {
  item: CompanyProductDto;
  companyId: string;
  onChanged: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onRemove() {
    setRemoving(true);
    setError(null);
    try {
      await removeCompanyProduct(companyId, item.id);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover.");
      setRemoving(false);
    }
  }

  return (
    <div
      data-testid="company-product-row"
      className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface px-3 py-2.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="font-sans text-xs font-semibold text-text">
            {item.productName ?? "Produto removido do catálogo"}
            {item.productCode ? ` (${item.productCode})` : ""}
          </span>
          <span className="font-sans text-[11px] text-text-muted">
            Qtd. {item.quantity} · {formatCurrencyBRL(Number(item.estimatedPrice))}
            {item.notes ? ` · ${item.notes}` : ""}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ItemDialog
            companyId={companyId}
            item={item}
            trigger={
              <Button type="button" variant="secondary" className="h-7 px-2 text-[11px]">
                Editar
              </Button>
            }
            onSaved={onChanged}
          />
          <Button
            type="button"
            variant="ghost"
            className="h-7 px-2 text-[11px]"
            disabled={removing}
            onClick={() => void onRemove()}
          >
            Remover
          </Button>
        </div>
      </div>
      {error ? <InlineError message={error} className="text-[11px]" /> : null}
    </div>
  );
}

function ItemDialog({
  companyId,
  item,
  trigger,
  onSaved,
}: {
  companyId: string;
  item?: CompanyProductDto;
  trigger: ReactNode;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [form, setForm] = useState<ItemFormState>(() => (item ? itemToForm(item) : emptyForm()));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isEdit = Boolean(item);

  useEffect(() => {
    if (!open) return;
    listProducts("ativo").then(setProducts);
  }, [open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setForm(item ? itemToForm(item) : emptyForm());
      setError(null);
    }
  }

  function onSelectProduct(productId: string) {
    const product = products.find((p) => p.id === productId);
    setForm((current) => ({
      ...current,
      productId,
      estimatedPrice: product ? product.referencePrice : current.estimatedPrice,
    }));
  }

  async function onSubmit() {
    const quantity = Number(form.quantity.replace(",", "."));
    const estimatedPrice = Number(form.estimatedPrice.replace(",", "."));
    if (!isEdit && !form.productId) {
      setError("Selecione um produto do catálogo.");
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setError("Quantidade inválida.");
      return;
    }
    if (!Number.isFinite(estimatedPrice) || estimatedPrice < 0) {
      setError("Preço estimado inválido.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (isEdit && item) {
        await updateCompanyProduct(companyId, item.id, {
          quantity,
          estimatedPrice,
          notes: form.notes.trim() || undefined,
        });
      } else {
        await createCompanyProduct(companyId, {
          productId: form.productId,
          quantity,
          estimatedPrice,
          notes: form.notes.trim() || undefined,
        });
      }
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSubmitting(false);
    }
  }

  const productOptions: SelectOption[] = [
    { value: "", label: "Selecione…" },
    ...products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` })),
  ];

  return (
    <Dialog
      trigger={trigger}
      title={isEdit ? "Editar produto vinculado" : "Vincular produto à empresa"}
      description="Registro de relacionamento — não vira Proposta."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <div className="flex flex-col gap-3">
        {!isEdit ? (
          <Field label="Produto" htmlFor="company-product-product">
            <Select
              id="company-product-product"
              value={form.productId}
              onValueChange={onSelectProduct}
              options={productOptions}
              placeholder="Selecione"
            />
          </Field>
        ) : null}
        <Field label="Quantidade" htmlFor="company-product-quantity">
          <input
            id="company-product-quantity"
            inputMode="decimal"
            value={form.quantity}
            onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            className="w-full rounded-md border border-border bg-surface px-3 py-1.5 font-sans text-xs text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Preço estimado (R$)" htmlFor="company-product-price">
          <input
            id="company-product-price"
            inputMode="decimal"
            value={form.estimatedPrice}
            onChange={(event) => setForm({ ...form, estimatedPrice: event.target.value })}
            className="w-full rounded-md border border-border bg-surface px-3 py-1.5 font-sans text-xs text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Observações (opcional)" htmlFor="company-product-notes">
          <textarea
            id="company-product-notes"
            value={form.notes}
            onChange={(event) => setForm({ ...form, notes: event.target.value })}
            className="min-h-[56px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button
          type="button"
          variant="primary"
          className="mt-1 h-8 text-xs"
          disabled={submitting}
          onClick={() => void onSubmit()}
        >
          {submitting ? "Salvando…" : "Salvar"}
        </Button>
      </div>
    </Dialog>
  );
}
