import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ApiError } from "../../api/client.js";
import {
  createOpportunityProduct,
  getApprovedBom,
  listOpportunityProducts,
  promoteOpportunityProducts,
  removeOpportunityProduct,
  updateOpportunityProduct,
  type OpportunityProductDto,
} from "../../api/opportunity-products.js";
import { listProducts, type ProductDto } from "../../api/products.js";
import type { ProposalDetailDto } from "../../api/proposals.js";
import { formatCurrencyBRL } from "./format.js";
import { ProposalItemsTable } from "../proposals/ProposalItemsTable.js";
import { formatEventDateShort } from "../../shared/datetime.js";
import { InputDeReais, Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { lerNumero } from "../../shared/numero.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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

type ButtonVariant = "primary" | "secondary" | "ghost";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

/** Estado vazio local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento local — mesma anatomia do `SkeletonStack` do pacote
 * compartilhado, sem o import. */
function SkeletonStack({ widths = ["70%", "45%", "85%"] }: { widths?: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

type BadgeTone = "success" | "inactive";

const badgeToneClasses: Record<BadgeTone, string> = {
  success: "bg-success-bg text-success",
  inactive: "bg-inactive-bg text-inactive",
};

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      {children}
    </span>
  );
}

export interface OpportunityProductsPanelProps {
  /** Mesmo padrão de `StakeholdersPanel`/`DocumentsPanel`: o pai lê de `useParams` sem `strict`. */
  opportunityId: string | undefined;
  /** Disparado depois de uma promoção real — o pai pode recarregar resumo/aba Propostas. */
  onPromoted?: () => void;
  /** CRM-ENT: muda quando o canal ao vivo avisa que algo chegou do Pre-Sales — recarrega rascunho e BOM. */
  refreshKey?: number;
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
  refreshKey = 0,
}: OpportunityProductsPanelProps) {
  const criar = useChaveDeCriacao();
  // CRM-AUD2: adicionar/editar/remover produto e promover a Proposta exigem `business.write`.
  const podeEscrever = usePodeEscrever();
  const [items, setItems] = useState<OpportunityProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [promoteError, setPromoteError] = useState<string | null>(null);

  const [bomProposal, setBomProposal] = useState<ProposalDetailDto | null>(null);
  const [bomLoading, setBomLoading] = useState(true);
  const [bomError, setBomError] = useState<string | null>(null);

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

  /**
   * Busca separada da intenção acima (C5): fonte (Proposta aprovada, D21) e recorte de erro
   * próprios — uma 404 ou 500 aqui não pode aparecer como "sem produtos vinculados" nem
   * derrubar a seção de rascunho/histórico, que é outra pergunta.
   */
  const loadBom = useCallback(() => {
    if (!opportunityId) return Promise.resolve();
    return getApprovedBom(opportunityId)
      .then((result) => {
        setBomProposal(result.proposal);
        setBomError(null);
      })
      .catch((err) => {
        setBomError(
          err instanceof ApiError ? err.message : "Não foi possível carregar o BOM aprovado.",
        );
      })
      .finally(() => setBomLoading(false));
  }, [opportunityId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    void loadBom();
  }, [loadBom, refreshKey]);

  async function onPromote() {
    if (!opportunityId) return;
    setPromoting(true);
    setPromoteError(null);
    try {
      await criar((chave) => promoteOpportunityProducts(opportunityId, chave));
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
  const approvedProposalId = bomProposal?.id ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-sans text-xs font-semibold text-text-soft">
          Rascunho ({draftItems.length})
        </h3>
        {podeEscrever ? (
          <div className="flex items-center gap-2">
            <ItemDialog
              opportunityId={opportunityId}
              trigger={
                <Button type="button" variant="secondary" className="px-2.5 py-1 type-button-sm">
                  + Produto
                </Button>
              }
              onSaved={load}
            />
            <Button
              type="button"
              variant="primary"
              className="px-2.5 py-1 type-button-sm"
              disabled={draftItems.length === 0 || promoting}
              onClick={() => void onPromote()}
              data-testid="opportunity-products-promote"
            >
              {promoting ? "Promovendo…" : "Promover a Proposta"}
            </Button>
          </div>
        ) : null}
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
            <ItemRow
              key={item.id}
              item={item}
              opportunityId={opportunityId}
              onChanged={load}
              approvedProposalId={approvedProposalId}
            />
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
              <ItemRow
                key={item.id}
                item={item}
                opportunityId={opportunityId}
                onChanged={load}
                approvedProposalId={approvedProposalId}
              />
            ))}
          </div>
        </section>
      ) : null}

      <div className="border-t border-border" aria-hidden="true" />

      <ApprovedBomSection proposal={bomProposal} loading={bomLoading} error={bomError} />
    </div>
  );
}

function statusBadge(
  item: OpportunityProductDto,
  approvedProposalId: string | null,
): { label: string; variant: BadgeTone } {
  if (item.promotedProposalId) {
    if (approvedProposalId && item.promotedProposalId === approvedProposalId) {
      return {
        label: `Nesta proposta aprovada (v${item.promotedProposalVersion ?? "?"})`,
        variant: "success",
      };
    }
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
  approvedProposalId,
}: {
  item: OpportunityProductDto;
  opportunityId: string;
  onChanged: () => void;
  approvedProposalId: string | null;
}) {
  const podeEscrever = usePodeEscrever();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badge = statusBadge(item, approvedProposalId);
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
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="font-sans text-xs font-semibold text-text">
            {item.productName ?? "Produto removido do catálogo"}
            {item.productCode ? (
              <span className="ml-1 type-meta font-normal text-text-muted">
                ({item.productCode})
              </span>
            ) : null}
          </span>
          <span className=" type-meta text-text-muted">
            Qtd. {item.quantity} · {formatCurrencyBRL(Number(item.estimatedPrice))}
          </span>
          {item.notes ? (
            <span className="font-sans type-aux text-text-muted">{item.notes}</span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={badge.variant}>{badge.label}</Badge>
          {!promoted && podeEscrever ? (
            <>
              <ItemDialog
                opportunityId={opportunityId}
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
            </>
          ) : null}
        </div>
      </div>
      {error ? <InlineError message={error} className="type-aux" /> : null}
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
        await updateOpportunityProduct(opportunityId, item.id, {
          quantity,
          estimatedPrice,
          notes: form.notes.trim() || undefined,
        });
      } else {
        await criar((chave) =>
          createOpportunityProduct(
            opportunityId,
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

  return (
    <FormDialog
      tamanho="longo"
      trigger={trigger}
      title={isEdit ? "Editar produto vinculado" : "Vincular produto à oportunidade"}
      description="Rascunho informal — só vira proposta ao clicar em Promover a Proposta."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void onSubmit();
        }}
      >
        <Grade>
          {!isEdit ? (
            <Campo label="Produto" htmlFor="opportunity-product-product" largura="metade">
              <select
                id="opportunity-product-product"
                value={form.productId}
                onChange={(event) => onSelectProduct(event.target.value)}
                className="border-border-strong bg-surface text-text"
              >
                <option value="">Selecione…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </Campo>
          ) : null}
          <Campo label="Quantidade" htmlFor="opportunity-product-quantity" largura="curto">
            <Input
              id="opportunity-product-quantity"
              inputMode="decimal"
              value={form.quantity}
              onChange={(event) => setForm({ ...form, quantity: event.target.value })}
            />
          </Campo>
          <Campo label="Preço estimado (R$)" htmlFor="opportunity-product-price" largura="curto">
            <InputDeReais
              id="opportunity-product-price"
              inputMode="decimal"
              value={form.estimatedPrice}
              onChange={(event) => setForm({ ...form, estimatedPrice: event.target.value })}
            />
          </Campo>
          <Campo
            label="Observações (opcional)"
            htmlFor="opportunity-product-notes"
            largura="inteiro"
          >
            <textarea
              id="opportunity-product-notes"
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
              className="border-border-strong bg-surface text-text"
            />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar" enviando={submitting} />
      </form>
    </FormDialog>
  );
}

/**
 * Proveniência do BOM aprovado (achado da revisão de UX, item C5): a linha `source: "proposal"`
 * da trilha de valor só é gravada pela ingestão do Pre-Sales depois de aprovação confirmada
 * (`opportunity-products.service.ts`, `escolherPropostaAprovada`) — por isso sempre há
 * `proposal.version` (número da proposta no CRM, mesmo rótulo usado em `ProposalsPage.tsx`) e,
 * na prática, `proposal.presales.presalesVersion` (versão do lado do Pre-Sales, mesmo rótulo de
 * `ProposalsPanel.tsx`). `presales`/`approvedAt` continuam opcionais no tipo — a frase se ajusta
 * sem os dois, nunca inventa dado.
 */
function describeApprovedBomOrigin(proposal: ProposalDetailDto): string {
  const parts = [`proposta v${proposal.version}`];
  if (proposal.presales) parts.push(`versão ${proposal.presales.presalesVersion}`);
  if (proposal.presales?.approvedAt) {
    parts.push(`em ${formatEventDateShort(proposal.presales.approvedAt)}`);
  }
  return proposal.presales
    ? `Entregue pelo CMPCP — ${parts.join(", ")}`
    : `Aprovado no CMPCP — ${parts.join(", ")}`;
}

/**
 * Segunda seção da aba Produtos (C5, decisão do dono 24/09/2026) — o BOM da proposta aprovada,
 * somente leitura. "Aprovada" é a MESMA proposta que a D21 já usou para o valor corrente da
 * oportunidade (`ValueTrailService` via `GET /opportunity-products/approved-bom`); esta seção
 * nunca recalcula preço/desconto, só mostra o que `ProposalsService.findById` já devolve.
 *
 * Os três estados que NÃO podem desaparecer em silêncio: carregando, erro (API falhou — nunca
 * mostrado como "sem proposta") e "sem proposta aprovada ainda" (estado real, não ausência de
 * dado).
 *
 * Achado da revisão de UX (item C5): só o Badge "Somente leitura" não deixava óbvio que esta
 * seção não é editável — risco apontado pelo dono (24/09) de alguém tentar editar o BOM. Fundo
 * `bg-neutral-50` (mesmo token já usado em `ProposalsPanel.tsx`, componente `OrigemPresales`,
 * para "isto veio de fora, é read-only") separa visualmente esta seção da lista editável de
 * rascunho/histórico acima, que usa `bg-surface` (ver `ItemRow`). A tabela em si já não tinha
 * nenhum affordance de edição (sem hover de linha, sem cursor de texto) — não precisou mudar.
 */
function ApprovedBomSection({
  proposal,
  loading,
  error,
}: {
  proposal: ProposalDetailDto | null;
  loading: boolean;
  error: string | null;
}) {
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-neutral-50 p-4"
      data-testid="opportunity-products-approved-bom"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="font-sans text-xs font-semibold text-text-soft">BOM aprovado</h3>
          {!loading && !error && proposal ? (
            <p className="font-sans type-aux text-text-muted">
              {describeApprovedBomOrigin(proposal)}
            </p>
          ) : null}
        </div>
        <Badge variant="inactive">Somente leitura</Badge>
      </header>

      {loading ? <SkeletonStack widths={["60%", "90%", "40%"]} /> : null}

      {!loading && error ? <InlineError message={error} variant="banner" /> : null}

      {!loading && !error && !proposal ? (
        <EmptyState
          title="Nenhuma proposta entregue ainda"
          description="O BOM aparece aqui assim que o CMPCP entregar uma proposta nesta oportunidade — sempre a versão mais recente, com os itens e os códigos."
        />
      ) : null}

      {!loading && !error && proposal ? (
        <div className="flex flex-col gap-2">
          <ProposalItemsTable
            items={proposal.items}
            currency={proposal.currency}
            totalValue={proposal.totalValue}
            semPreco={proposal.priceMissing}
            legenda={`Itens da proposta v${proposal.version}`}
            impostoIncluso={proposal.presales?.taxIncluded}
          />
        </div>
      ) : null}
    </section>
  );
}
