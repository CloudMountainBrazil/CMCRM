import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge, Button, Dialog, EmptyState, Field, Select, SkeletonStack } from "design-system";
import type { BadgeVariant, SelectOption } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  createOpportunityProduct,
  listOpportunityProducts,
  promoteOpportunityProducts,
  removeOpportunityProduct,
  updateOpportunityProduct,
  type OpportunityProductDto,
} from "../../api/opportunity-products.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { formatCurrencyBRL } from "./format.js";

interface ItemFormState {
  productId: string;
  quantity: string;
  estimatedPrice: string;
  notes: string;
}

function emptyForm(): ItemFormState {
  return { productId: "", quantity: "1", estimatedPrice: "", notes: "" };
}

function itemToForm(item: OpportunityProductDto): ItemFormState {
  return {
    productId: item.productId ?? "",
    quantity: item.quantity,
    estimatedPrice: item.estimatedPrice,
    notes: item.notes ?? "",
  };
}

export interface OpportunityProductsPanelProps {
  /** Mesmo padrão de `StakeholdersPanel`/`DocumentsPanel`: o pai lê de `useParams` sem `strict`. */
  opportunityId: string | undefined;
  /** Disparado depois de uma promoção real — o pai pode recarregar resumo/aba Propostas. */
  onPromoted?: () => void;
}

/**
 * Aba "Produtos" real da Oportunidade 360 (F3 do programa CMCRM, prompt da F3) — vínculo
 * produto↔oportunidade fora de uma Proposta, rascunho/pré-proposta informal reaproveitando o
 * catálogo real. "Promover a Proposta" migra os itens de rascunho para uma Proposta de verdade
 * (`POST /proposals`, um clique) — depois disso o item vira histórico read-only (regra de
 * reconciliação do prompt da F3: preço real passa a morar só na Proposta).
 */
export function OpportunityProductsPanel({
  opportunityId,
  onPromoted,
}: OpportunityProductsPanelProps) {
  const [items, setItems] = useState<OpportunityProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!opportunityId) return Promise.resolve();
    return listOpportunityProducts(opportunityId)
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
  }, [opportunityId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onPromote() {
    if (!opportunityId) return;
    setPromoting(true);
    setPromoteError(null);
    try {
      await promoteOpportunityProducts(opportunityId);
      await load();
      onPromoted?.();
    } catch (err) {
      setPromoteError(
        err instanceof ApiError ? err.message : "Não foi possível promover a proposta.",
      );
    } finally {
      setPromoting(false);
    }
  }

  if (!opportunityId) return null;
  if (loading) return <SkeletonStack />;
  if (loadError) return <InlineError message={loadError} variant="banner" />;

  const draftItems = items.filter((item) => !item.promotedProposalId);
  const promotedItems = items.filter((item) => item.promotedProposalId);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-sans text-xs font-semibold text-text-soft">
          Rascunho ({draftItems.length})
        </h3>
        <div className="flex items-center gap-2">
          <ItemDialog
            opportunityId={opportunityId}
            trigger={
              <Button type="button" variant="secondary" className="h-8 px-2.5 text-xs">
                + Produto
              </Button>
            }
            onSaved={load}
          />
          <Button
            type="button"
            variant="primary"
            className="h-8 px-2.5 text-xs"
            disabled={draftItems.length === 0 || promoting}
            onClick={() => void onPromote()}
            data-testid="opportunity-products-promote"
          >
            {promoting ? "Promovendo…" : "Promover a Proposta"}
          </Button>
        </div>
      </div>
      {promoteError ? <InlineError message={promoteError} /> : null}

      {draftItems.length === 0 ? (
        <EmptyState
          title="Nenhum produto vinculado ainda"
          description="Adicione produtos do catálogo para montar um rascunho — nada vira Proposta até você clicar em Promover."
        />
      ) : (
        <div className="flex flex-col gap-2" data-testid="opportunity-products-draft-list">
          {draftItems.map((item) => (
            <ItemRow key={item.id} item={item} opportunityId={opportunityId} onChanged={load} />
          ))}
        </div>
      )}

      {promotedItems.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="font-sans text-xs font-semibold text-text-soft">
            Histórico (já promovidos)
          </h3>
          <div className="flex flex-col gap-2" data-testid="opportunity-products-promoted-list">
            {promotedItems.map((item) => (
              <ItemRow key={item.id} item={item} opportunityId={opportunityId} onChanged={load} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function statusBadge(item: OpportunityProductDto): { label: string; variant: BadgeVariant } {
  if (item.promotedProposalId) {
    return {
      label: `Virou Proposta v${item.promotedProposalVersion ?? "?"}`,
      variant: "success",
    };
  }
  return { label: "Rascunho", variant: "inactive" };
}

function ItemRow({
  item,
  opportunityId,
  onChanged,
}: {
  item: OpportunityProductDto;
  opportunityId: string;
  onChanged: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badge = statusBadge(item);
  const promoted = Boolean(item.promotedProposalId);

  async function onRemove() {
    setRemoving(true);
    setError(null);
    try {
      await removeOpportunityProduct(opportunityId, item.id);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover.");
      setRemoving(false);
    }
  }

  return (
    <div
      data-testid="opportunity-product-row"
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
          <Badge variant={badge.variant}>{badge.label}</Badge>
          {!promoted ? (
            <>
              <ItemDialog
                opportunityId={opportunityId}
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
            </>
          ) : null}
        </div>
      </div>
      {error ? <InlineError message={error} className="text-[11px]" /> : null}
    </div>
  );
}

function ItemDialog({
  opportunityId,
  item,
  trigger,
  onSaved,
}: {
  opportunityId: string;
  item?: OpportunityProductDto;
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
        await updateOpportunityProduct(opportunityId, item.id, {
          quantity,
          estimatedPrice,
          notes: form.notes.trim() || undefined,
        });
      } else {
        await createOpportunityProduct(opportunityId, {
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
      title={isEdit ? "Editar produto vinculado" : "Vincular produto à oportunidade"}
      description="Rascunho informal — só vira Proposta real ao clicar em Promover a Proposta."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <div className="flex flex-col gap-3">
        {!isEdit ? (
          <Field label="Produto" htmlFor="opportunity-product-product">
            <Select
              id="opportunity-product-product"
              value={form.productId}
              onValueChange={onSelectProduct}
              options={productOptions}
              placeholder="Selecione"
            />
          </Field>
        ) : null}
        <Field label="Quantidade" htmlFor="opportunity-product-quantity">
          <input
            id="opportunity-product-quantity"
            inputMode="decimal"
            value={form.quantity}
            onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            className="w-full rounded-md border border-border bg-surface px-3 py-1.5 font-sans text-xs text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Preço estimado (R$)" htmlFor="opportunity-product-price">
          <input
            id="opportunity-product-price"
            inputMode="decimal"
            value={form.estimatedPrice}
            onChange={(event) => setForm({ ...form, estimatedPrice: event.target.value })}
            className="w-full rounded-md border border-border bg-surface px-3 py-1.5 font-sans text-xs text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Observações (opcional)" htmlFor="opportunity-product-notes">
          <textarea
            id="opportunity-product-notes"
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
