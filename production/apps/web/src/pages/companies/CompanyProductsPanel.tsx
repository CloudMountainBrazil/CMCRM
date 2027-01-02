import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Select as RadixSelect } from "radix-ui";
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
import { InputDeReais, Acoes, Campo, FormDialog, Grade } from "../../shared/Formulario.js";
import { lerNumero } from "../../shared/numero.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/*
 * Fecho da pasta Empresas (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline, sem o
 * pacote `design-system`. `Button`/`Dialog`/`EmptyState`/`Field`/`Select`/`SkeletonStack`
 * duplicam a mesma anatomia já usada em `CompaniesPage.tsx`/`CreateCompanyDialog.tsx`, nesta
 * mesma pasta.
 */

type ButtonVariant = "primary" | "secondary" | "ghost";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast hover:bg-brand-action-hover shadow-sm",
  secondary: "border-border-strong bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botão — mesma anatomia já usada em `pages/admin/ui.tsx`, em tamanho de linha. */
function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  // regra: se o chamador ja pede type-button-sm, a peca nao soma o type-button da base — as
  // duas utilities coexistindo deixavam o botao pequeno preso na familia mono do type-button.
  const isSmall = className.includes("type-button-sm");
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 ${isSmall ? "" : "type-button"} transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

/** Estado vazio — porta de `EmptyState.tsx`, sem o import. */
function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`), com os mesmos
 * três traços padrão do pacote: aqui o chamador não informa larguras. */
function SkeletonStack({ widths = ["70%", "45%", "85%"] }: { widths?: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

interface SelectOption {
  value: string;
  label: string;
}

/** Select — mesma anatomia do `Select` do pacote compartilhado, `radix-ui` direto. */
function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        id={id}
        className="flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent"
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
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-sm"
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
  // CRM-AUD2: vincular/editar/remover produto da empresa exige `business.write`.
  const podeEscrever = usePodeEscrever();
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
        {podeEscrever ? (
          <ItemDialog
            companyId={companyId}
            trigger={
              <Button type="button" variant="secondary" className="px-2.5 py-1 type-button-sm">
                + Produto
              </Button>
            }
            onSaved={load}
          />
        ) : null}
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
  const podeEscrever = usePodeEscrever();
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
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="font-sans text-xs font-semibold text-text">
            {item.productName ?? "Produto removido do catálogo"}
            {item.productCode ? ` (${item.productCode})` : ""}
          </span>
          <span className="font-sans type-aux text-text-muted">
            Qtd. {item.quantity} · {formatCurrencyBRL(Number(item.estimatedPrice))}
            {item.notes ? ` · ${item.notes}` : ""}
          </span>
        </div>
        {podeEscrever ? (
          <div className="flex items-center gap-2">
            <ItemDialog
              companyId={companyId}
              item={item}
              trigger={
                <Button type="button" variant="secondary" className="px-2.5 py-1 type-button-sm">
                  Editar
                </Button>
              }
              onSaved={onChanged}
            />
            <Button
              type="button"
              variant="ghost"
              className="px-2.5 py-1 type-button-sm"
              disabled={removing}
              onClick={() => void onRemove()}
            >
              Remover
            </Button>
          </div>
        ) : null}
      </div>
      {error ? <InlineError message={error} className="type-aux" /> : null}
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
  const criar = useChaveDeCriacao(open);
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
    const quantity = lerNumero(form.quantity);
    const estimatedPrice = lerNumero(form.estimatedPrice);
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
        await criar((chave) =>
          createCompanyProduct(
            companyId,
            {
              productId: form.productId,
              quantity,
              estimatedPrice,
              notes: form.notes.trim() || undefined,
            },
            chave,
          ),
        );
      }
      setOpen(false);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSubmitting(false);
    }
  }

  const productOptions: SelectOption[] = products.map((p) => ({
    value: p.id,
    label: `${p.code} — ${p.name}`,
  }));

  return (
    <FormDialog
      tamanho="longo"
      trigger={trigger}
      title={isEdit ? "Editar produto vinculado" : "Vincular produto à empresa"}
      description="Registro de relacionamento — não vira Proposta."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <div className="flex flex-col gap-3">
        <Grade>
          {!isEdit ? (
            <Campo label="Produto" htmlFor="company-product-product" largura="metade">
              <Select
                id="company-product-product"
                value={form.productId}
                onValueChange={onSelectProduct}
                options={productOptions}
                placeholder="Selecione…"
              />
            </Campo>
          ) : null}
          <Campo label="Quantidade" htmlFor="company-product-quantity" largura="curto">
            <input
              id="company-product-quantity"
              inputMode="decimal"
              value={form.quantity}
              onChange={(event) => setForm({ ...form, quantity: event.target.value })}
              className="border-border-strong bg-surface text-text"
            />
          </Campo>
          <Campo label="Preço estimado (R$)" htmlFor="company-product-price" largura="curto">
            <InputDeReais
              id="company-product-price"
              value={form.estimatedPrice}
              onChange={(event) => setForm({ ...form, estimatedPrice: event.target.value })}
              className="border-border-strong bg-surface text-text"
            />
          </Campo>
          <Campo label="Observações (opcional)" htmlFor="company-product-notes" largura="inteiro">
            <textarea
              id="company-product-notes"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
              className="border-border-strong bg-surface text-text"
            />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar" enviando={submitting} onConfirmar={() => void onSubmit()} />
      </div>
    </FormDialog>
  );
}
