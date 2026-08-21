import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Button, Dialog, Field, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { createProposal, type CreateProposalItemPayload } from "../../api/proposals.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { formatCurrencyBRL } from "../opportunities/format.js";

interface ItemDraft {
  productId: string;
  quantity: string;
  discountPercent: string;
}

function emptyItem(): ItemDraft {
  return { productId: "", quantity: "1", discountPercent: "0" };
}

export interface CreateProposalDialogProps {
  opportunityId: string;
  onCreated: () => void;
}

/**
 * "+ Proposta" real (Fase 8, doc 10 §3, critério central "criar uma proposta real, anexá-la
 * a uma oportunidade") — cria via `POST /proposals`, itens reais do catálogo (`GET
 * /products?status=ativo`), quantidade e desconto por item; valor total é CALCULADO PELO
 * BACKEND (`ProposalsService.create`, snapshot do preço do produto no momento da criação) —
 * o total mostrado aqui antes de submeter é só uma estimativa local com o mesmo preço de
 * referência, não o valor persistido.
 */
export function CreateProposalDialog({ opportunityId, onCreated }: CreateProposalDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [items, setItems] = useState<ItemDraft[]>([emptyItem()]);
  const [conditions, setConditions] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [responsibleUserId, setResponsibleUserId] = useState("");

  useEffect(() => {
    if (!open) return;
    listProducts("ativo").then(setProducts);
    listUsers().then(setUsers);
  }, [open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setItems([emptyItem()]);
      setConditions("");
      setValidUntil("");
      setResponsibleUserId("");
      setError(null);
    }
  }

  function updateItem(index: number, patch: Partial<ItemDraft>) {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function addItem() {
    setItems((current) => [...current, emptyItem()]);
  }

  function removeItem(index: number) {
    setItems((current) => current.filter((_, i) => i !== index));
  }

  function estimatedLineTotal(item: ItemDraft): number {
    const product = products.find((p) => p.id === item.productId);
    if (!product) return 0;
    const price = Number(product.referencePrice);
    const quantity = Number(item.quantity.replace(",", "."));
    const discount = Number(item.discountPercent.replace(",", "."));
    if (!Number.isFinite(price) || !Number.isFinite(quantity) || !Number.isFinite(discount))
      return 0;
    return Math.round(price * quantity * (1 - discount / 100) * 100) / 100;
  }

  const estimatedTotal = items.reduce((sum, item) => sum + estimatedLineTotal(item), 0);

  async function onSubmit() {
    setError(null);
    const validItems: CreateProposalItemPayload[] = [];
    for (const item of items) {
      if (!item.productId) continue;
      const quantity = Number(item.quantity.replace(",", "."));
      if (!Number.isFinite(quantity) || quantity <= 0) {
        setError("Quantidade inválida em um dos itens.");
        return;
      }
      const discountPercent = item.discountPercent.trim()
        ? Number(item.discountPercent.replace(",", "."))
        : 0;
      if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
        setError("Desconto inválido (0 a 100) em um dos itens.");
        return;
      }
      validItems.push({ productId: item.productId, quantity, discountPercent });
    }
    if (validItems.length === 0) {
      setError("Selecione ao menos um produto do catálogo.");
      return;
    }

    setSubmitting(true);
    try {
      await createProposal({
        opportunityId,
        items: validItems,
        conditions: conditions.trim() || undefined,
        validUntil: validUntil || undefined,
        responsibleUserId: responsibleUserId || undefined,
      });
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a proposta.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary" className="h-8 px-2.5 text-xs">
          + Proposta
        </Button>
      }
      title="Nova proposta"
      description="Cria uma proposta real vinculada a esta oportunidade, com itens do catálogo."
      open={open}
      onOpenChange={handleOpenChange}
      className="max-w-[520px]"
    >
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void onSubmit();
        }}
      >
        <div className="flex flex-col gap-2">
          {items.map((item, index) => (
            <div
              key={index}
              className="flex items-end gap-2 rounded-ds border border-border bg-mist/40 p-2"
            >
              <Field label="Produto" htmlFor={`proposal-item-${index}-product`} className="flex-1">
                <Select
                  id={`proposal-item-${index}-product`}
                  value={item.productId}
                  onValueChange={(value) => updateItem(index, { productId: value })}
                  options={[
                    { value: "", label: "Selecione…" },
                    ...products.map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` })),
                  ]}
                />
              </Field>
              <Field label="Qtd." htmlFor={`proposal-item-${index}-qty`} className="w-16">
                <input
                  id={`proposal-item-${index}-qty`}
                  inputMode="decimal"
                  value={item.quantity}
                  onChange={(event) => updateItem(index, { quantity: event.target.value })}
                  className="w-full rounded-md border border-border bg-surface px-2 py-1.5 font-sans text-xs text-text outline-none focus:border-accent"
                />
              </Field>
              <Field label="Desc. %" htmlFor={`proposal-item-${index}-discount`} className="w-16">
                <input
                  id={`proposal-item-${index}-discount`}
                  inputMode="decimal"
                  value={item.discountPercent}
                  onChange={(event) => updateItem(index, { discountPercent: event.target.value })}
                  className="w-full rounded-md border border-border bg-surface px-2 py-1.5 font-sans text-xs text-text outline-none focus:border-accent"
                />
              </Field>
              <Button
                type="button"
                variant="secondary"
                className="h-8 px-2 text-xs"
                disabled={items.length === 1}
                onClick={() => removeItem(index)}
              >
                Remover
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="secondary"
            className="h-7 self-start px-2 text-xs"
            onClick={addItem}
          >
            + Item
          </Button>
        </div>

        <Field label="Condições (opcional)" htmlFor="proposal-conditions">
          <textarea
            id="proposal-conditions"
            value={conditions}
            onChange={(event) => setConditions(event.target.value)}
            placeholder="Ex.: pagamento em 3 parcelas; instalação em até 60 dias após aceite."
            className="min-h-[56px] w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Válida até (opcional)" htmlFor="proposal-valid-until">
          <input
            id="proposal-valid-until"
            type="date"
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
            className="w-full rounded-md border border-border bg-surface px-3 py-2 font-sans text-[13px] text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Responsável (opcional)" htmlFor="proposal-responsible">
          <Select
            id="proposal-responsible"
            value={responsibleUserId}
            onValueChange={setResponsibleUserId}
            options={[
              { value: "", label: "Sem responsável definido" },
              ...users.map((u) => ({ value: u.id, label: u.name })),
            ]}
          />
        </Field>

        <p className="font-sans text-[11px] text-text-muted">
          Estimativa: {formatCurrencyBRL(estimatedTotal)} (o valor real é calculado pelo backend ao
          salvar)
        </p>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar proposta"}
        </Button>
      </form>
    </Dialog>
  );
}
