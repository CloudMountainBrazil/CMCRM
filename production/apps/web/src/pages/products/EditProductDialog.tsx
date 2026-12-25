import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import {
  deleteProduct,
  getProductUsage,
  updateProduct,
  type ProductDto,
} from "../../api/products.js";
import {
  InputDeReais,
  Acoes,
  Campo,
  FormDialog,
  Grade,
  Input,
  Selecao,
} from "../../shared/Formulario.js";
import { lerNumero } from "../../shared/numero.js";

const STATUS_OPTIONS = [
  { value: "ativo", label: "Ativo" },
  { value: "inativo", label: "Inativo" },
];

const editProductSchema = z.object({
  code: z.string().min(1, "Informe o código."),
  name: z.string().min(1, "Informe o nome."),
  description: z.string().optional(),
  category: z.string().optional(),
  unit: z.string().optional(),
  referencePrice: z.string().min(1, "Informe o preço de referência."),
  status: z.string(),
});

type EditProductFormValues = z.infer<typeof editProductSchema>;

export interface EditProductDialogProps {
  product: ProductDto;
  onSaved: () => void;
  onDeleted: () => void;
}

/**
 * U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060) — extraído de `EditProductDialog` (componente de
 * nível superior, não um ramo inline) para manter a complexidade cognitiva do dialog dentro
 * do limite da casa. Mostra o "aviso de uso" (propostas que referenciam o produto) antes de
 * confirmar a remoção.
 */
function DeleteProductConfirmation({
  productName,
  loadingUsage,
  proposalCount,
  deleting,
  error,
  onCancel,
  onConfirm,
}: {
  productName: string;
  loadingUsage: boolean;
  proposalCount: number | null;
  deleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="font-sans type-aux text-text-soft">
        Tem certeza que quer remover <strong>{productName}</strong> do catálogo? Esta ação não tem
        volta.
      </p>
      {loadingUsage ? (
        <p className="font-sans type-aux text-text-muted">Conferindo uso em propostas…</p>
      ) : null}
      {!loadingUsage && proposalCount && proposalCount > 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-neutral-50 px-3 py-2 font-sans type-aux text-text">
          Este produto aparece em {proposalCount} {proposalCount === 1 ? "proposta" : "propostas"}{" "}
          já criada{proposalCount === 1 ? "" : "s"}. As propostas continuam intactas (cada item
          guarda sua própria cópia de nome e preço), mas deixam de apontar para este produto do
          catálogo.
        </p>
      ) : null}
      {error ? <InlineError message={error} /> : null}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={deleting}
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={onConfirm}
          className="inline-flex items-center gap-1.5 rounded-lg border border-danger bg-surface px-3 py-1.5 type-button text-danger hover:bg-danger-bg disabled:cursor-not-allowed disabled:opacity-45"
        >
          {deleting ? "Removendo…" : "Remover mesmo assim"}
        </button>
      </div>
    </div>
  );
}

/**
 * "Editar"/"Remover" reais de um produto do catalogo (Fase 8, doc 10 S3, "CRUD" completo) —
 * `product_id` de itens de propostas ja criadas usa `on delete set null` (migration 0010),
 * entao remover aqui nunca corrompe uma proposta existente (cada item ja tem sua propria
 * copia de nome/preco). U-CRMB-05 (QA F2, CMCRM-060): não corromper não é o mesmo que não
 * avisar — o VÍNCULO com o produto desaparecia em silêncio; a confirmação agora mostra em
 * quantas propostas o produto está referenciado ANTES de remover.
 *
 * Fase 3 do refactor de interface: `Dialog`/`Field`/`Input`/`Select` saem de `design-system`
 * e passam a ser os locais de `./ui.js`, classes Tailwind inline (doc VOCABULARIO-DE-CLASSES.md).
 */
export function EditProductDialog({ product, onSaved, onDeleted }: EditProductDialogProps) {
  const podeEscrever = usePodeEscrever();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * U-CRMB-05 (QA F2, 08/11/2026, CMCRM-060): "Remover" executava no 1º clique, sem
   * confirmação nem aviso de que o produto está em uso (ligado a propostas já criadas).
   * `confirmingDelete` troca o corpo do dialog pela confirmação; `usage` chega ao abri-la.
   */
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [proposalCount, setProposalCount] = useState<number | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<EditProductFormValues>({
    resolver: zodResolver(editProductSchema),
    defaultValues: {
      code: product.code,
      name: product.name,
      description: product.description ?? "",
      category: product.category ?? "",
      unit: product.unit,
      referencePrice: product.referencePrice,
      status: product.status,
    },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
      setConfirmingDelete(false);
      setProposalCount(null);
    }
  }

  function openDeleteConfirmation() {
    setConfirmingDelete(true);
    setError(null);
    setLoadingUsage(true);
    getProductUsage(product.id)
      .then((usage) => setProposalCount(usage.proposalCount))
      .catch(() => setProposalCount(null))
      .finally(() => setLoadingUsage(false));
  }

  async function onSubmit(values: EditProductFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const referencePrice = lerNumero(values.referencePrice);
      if (!Number.isFinite(referencePrice) || referencePrice < 0) {
        setError("Preço de referência inválido.");
        setSubmitting(false);
        return;
      }
      await updateProduct(product.id, {
        code: values.code,
        name: values.name,
        // CRM-CNPJ: esvaziar APAGA (`null`); unidade é obrigatória e vazia volta 400 com mensagem.
        description: values.description || null,
        category: values.category || null,
        unit: values.unit,
        referencePrice,
        status: values.status as ProductDto["status"],
      });
      onSaved();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar o produto.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      await deleteProduct(product.id);
      onDeleted();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover o produto.");
    } finally {
      setDeleting(false);
    }
  }

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <FormDialog
      tamanho="longo"
      trigger={
        <button
          type="button"
          aria-description={product.name}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 type-button-sm text-text hover:bg-neutral-100"
        >
          Editar
        </button>
      }
      title={`Editar ${product.name}`}
      description="Altere ou remova este item do catálogo."
      open={open}
      onOpenChange={handleOpenChange}
    >
      {confirmingDelete ? (
        <DeleteProductConfirmation
          productName={product.name}
          loadingUsage={loadingUsage}
          proposalCount={proposalCount}
          deleting={deleting}
          error={error}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => void handleDelete()}
        />
      ) : (
        <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
          <Grade>
            <Campo
              label="Código"
              htmlFor={`product-${product.id}-code`}
              largura="curto"
              error={Boolean(errors.code)}
              help={errors.code?.message}
            >
              <Input
                id={`product-${product.id}-code`}
                error={Boolean(errors.code)}
                {...register("code")}
              />
            </Campo>
            <Campo
              label="Nome"
              htmlFor={`product-${product.id}-name`}
              largura="metade"
              error={Boolean(errors.name)}
              help={errors.name?.message}
            >
              <Input
                id={`product-${product.id}-name`}
                error={Boolean(errors.name)}
                {...register("name")}
              />
            </Campo>
            <Campo label="Unidade" htmlFor={`product-${product.id}-unit`} largura="curto">
              <Input id={`product-${product.id}-unit`} {...register("unit")} />
            </Campo>
            <Campo
              label="Categoria (opcional)"
              htmlFor={`product-${product.id}-category`}
              largura="metade"
            >
              <Input id={`product-${product.id}-category`} {...register("category")} />
            </Campo>
            <Campo
              label="Preço de referência"
              htmlFor={`product-${product.id}-price`}
              largura="curto"
              error={Boolean(errors.referencePrice)}
              help={errors.referencePrice?.message}
            >
              <InputDeReais
                id={`product-${product.id}-price`}
                inputMode="decimal"
                error={Boolean(errors.referencePrice)}
                name="referencePrice"
                value={watch("referencePrice") ?? ""}
                onChange={(event) => setValue("referencePrice", event.target.value)}
              />
            </Campo>
            <Campo label="Situação" htmlFor={`product-${product.id}-status`} largura="curto">
              <Selecao
                id={`product-${product.id}-status`}
                value={watch("status")}
                onValueChange={(value) => setValue("status", value)}
                options={STATUS_OPTIONS}
              />
            </Campo>
            <Campo
              label="Descrição (opcional)"
              htmlFor={`product-${product.id}-description`}
              largura="inteiro"
            >
              <Input id={`product-${product.id}-description`} {...register("description")} />
            </Campo>
          </Grade>
          {error ? <InlineError message={error} /> : null}
          <Acoes
            rotulo="Salvar"
            enviando={submitting}
            desabilitado={deleting}
            extra={
              <button
                type="button"
                disabled={deleting || submitting}
                onClick={openDeleteConfirmation}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Remover
              </button>
            }
          />
        </form>
      )}
    </FormDialog>
  );
}
