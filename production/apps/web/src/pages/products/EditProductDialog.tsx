import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { deleteProduct, updateProduct, type ProductDto } from "../../api/products.js";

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
 * "Editar"/"Remover" reais de um produto do catálogo (Fase 8, doc 10 §3, "CRUD" completo) —
 * `product_id` de itens de propostas já criadas usa `on delete set null` (migration 0010),
 * então remover aqui nunca corrompe uma proposta existente (cada item já tem sua própria
 * cópia de nome/preço).
 */
export function EditProductDialog({ product, onSaved, onDeleted }: EditProductDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    }
  }

  async function onSubmit(values: EditProductFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const referencePrice = Number(values.referencePrice.replace(",", "."));
      if (!Number.isFinite(referencePrice) || referencePrice < 0) {
        setError("Preço de referência inválido.");
        setSubmitting(false);
        return;
      }
      await updateProduct(product.id, {
        code: values.code,
        name: values.name,
        description: values.description || undefined,
        category: values.category || undefined,
        unit: values.unit || undefined,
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

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary" className="h-7 px-2 text-xs">
          Editar
        </Button>
      }
      title={`Editar ${product.name}`}
      description="Altera ou remove um item real do catálogo do CMCRM."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Código"
          htmlFor={`product-${product.id}-code`}
          error={Boolean(errors.code)}
          help={errors.code?.message}
        >
          <Input
            id={`product-${product.id}-code`}
            error={Boolean(errors.code)}
            {...register("code")}
          />
        </Field>
        <Field
          label="Nome"
          htmlFor={`product-${product.id}-name`}
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input
            id={`product-${product.id}-name`}
            error={Boolean(errors.name)}
            {...register("name")}
          />
        </Field>
        <Field label="Descrição (opcional)" htmlFor={`product-${product.id}-description`}>
          <Input id={`product-${product.id}-description`} {...register("description")} />
        </Field>
        <Field label="Categoria (opcional)" htmlFor={`product-${product.id}-category`}>
          <Input id={`product-${product.id}-category`} {...register("category")} />
        </Field>
        <Field label="Unidade" htmlFor={`product-${product.id}-unit`}>
          <Input id={`product-${product.id}-unit`} {...register("unit")} />
        </Field>
        <Field
          label="Preço de referência"
          htmlFor={`product-${product.id}-price`}
          error={Boolean(errors.referencePrice)}
          help={errors.referencePrice?.message}
        >
          <Input
            id={`product-${product.id}-price`}
            inputMode="decimal"
            error={Boolean(errors.referencePrice)}
            {...register("referencePrice")}
          />
        </Field>
        <Field label="Situação" htmlFor={`product-${product.id}-status`}>
          <Select
            id={`product-${product.id}-status`}
            value={watch("status")}
            onValueChange={(value) => setValue("status", value)}
            options={STATUS_OPTIONS}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={deleting || submitting}
            onClick={() => void handleDelete()}
          >
            {deleting ? "Removendo…" : "Remover"}
          </Button>
          <Button type="submit" disabled={submitting || deleting}>
            {submitting ? "Salvando…" : "Salvar"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
