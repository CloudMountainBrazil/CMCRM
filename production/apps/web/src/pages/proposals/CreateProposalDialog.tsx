import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import {
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import { createProposal, type CreateProposalItemPayload } from "../../api/proposals.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { formatCurrencyBRL } from "../opportunities/format.js";

/*
 * Fase do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): `Button`/`Dialog`/`Field`/
 * `Select` saem de `design-system` e passam a ser locais deste arquivo, classes Tailwind
 * inline — mesma anatomia já usada em `pages/products/ui.tsx` (`radix-ui` direto, sem a camada
 * de animação do pacote compartilhado).
 */

type ButtonVariant = "primary" | "secondary";

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
};

/** Botão local — mesmo papel do `Button` do pacote compartilhado, sem o import. */
function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className ?? ""}`}
      {...props}
    />
  );
}

/** Rótulo do campo — escala de rótulo (texto curto, nunca a escala de seção). */
function Field({
  label,
  htmlFor,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-1.5 ${className ?? "max-w-80"}`}>
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Campo de formulário — vocabulário E (`h-[34px] rounded-lg border border-border-strong`). */
function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text outline-none focus:border-accent ${className ?? ""}`}
      {...props}
    />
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
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        id={id}
        className="flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent"
      >
        <RadixSelect.Value />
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

interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/** Modal — vocabulário C, a única excecao ao raio de 8px (`rounded-xl shadow-2xl`). */
function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  className,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none ${className ?? "max-w-[380px]"}`}
          >
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="type-card-title text-text">{title}</RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans type-aux text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            {children}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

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
function CreateProposalDialogInterno({ opportunityId, onCreated }: CreateProposalDialogProps) {
  const podeEscrever = usePodeEscrever();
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

  const escrita = useEscritaBloqueada();

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <Dialog
      trigger={
        <Button
          type="button"
          variant="primary"
          className="px-2.5 py-1 type-button-sm"
          disabled={escrita.desabilitado}
          title={escrita.dica}
        >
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
              className="flex items-end gap-2 rounded-lg border border-border bg-mist/40 p-2"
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
                <Input
                  id={`proposal-item-${index}-qty`}
                  inputMode="decimal"
                  value={item.quantity}
                  onChange={(event) => updateItem(index, { quantity: event.target.value })}
                />
              </Field>
              <Field label="Desc. %" htmlFor={`proposal-item-${index}-discount`} className="w-16">
                <Input
                  id={`proposal-item-${index}-discount`}
                  inputMode="decimal"
                  value={item.discountPercent}
                  onChange={(event) => updateItem(index, { discountPercent: event.target.value })}
                />
              </Field>
              <Button
                type="button"
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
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
            className="h-7 self-start px-2 type-aux"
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
            className="min-h-[56px] w-full rounded-lg border border-border-strong bg-surface px-3 py-2 font-sans text-xs text-text outline-none focus:border-accent"
          />
        </Field>
        <Field label="Válida até (opcional)" htmlFor="proposal-valid-until">
          <Input
            id="proposal-valid-until"
            type="date"
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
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

        <p className="font-sans type-aux text-text-muted">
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

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateProposalDialog(props: ComponentProps<typeof CreateProposalDialogInterno>) {
  return (
    <ComEscrita>
      <CreateProposalDialogInterno {...props} />
    </ComEscrita>
  );
}
