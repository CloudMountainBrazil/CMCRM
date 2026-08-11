import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input } from "design-system";
import { ApiError } from "../../api/client.js";
import { createProduct, type ProductDto } from "../../api/products.js";

const createProductSchema = z.object({
  code: z.string().min(1, "Informe o código."),
  name: z.string().min(1, "Informe o nome."),
  description: z.string().optional(),
  category: z.string().optional(),
  unit: z.string().optional(),
  referencePrice: z.string().min(1, "Informe o preço de referência."),
});

type CreateProductFormValues = z.infer<typeof createProductSchema>;

export interface CreateProductDialogProps {
  onCreated: () => void;
}

/**
 * "+ Produto" real (Fase 8, doc 10 §3) — o protótipo (`ProductsPage.tsx`) só listava o
 * catálogo, sem criação; aqui cria de verdade via `POST /products`, mesmo padrão de dialog
 * real já usado por `CreateCompanyDialog`/`CreateOpportunityDialog`.
 */
export function CreateProductDialog({ onCreated }: CreateProductDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateProductFormValues>({
    resolver: zodResolver(createProductSchema),
    defaultValues: {
      code: "",
      name: "",
      description: "",
      category: "",
      unit: "unidade",
      referencePrice: "",
    },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateProductFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const referencePrice = Number(values.referencePrice.replace(",", "."));
      if (!Number.isFinite(referencePrice) || referencePrice < 0) {
        setError("Preço de referência inválido.");
        setSubmitting(false);
        return;
      }
      const created: ProductDto = await createProduct({
        code: values.code,
        name: values.name,
        description: values.description || undefined,
        category: values.category || undefined,
        unit: values.unit || undefined,
        referencePrice,
      });
      void created;
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o produto.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          + Produto
        </Button>
      }
      title="Novo produto"
      description="Cria um item real no catálogo do CMCRM."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Código"
          htmlFor="product-code"
          error={Boolean(errors.code)}
          help={errors.code?.message}
        >
          <Input id="product-code" error={Boolean(errors.code)} {...register("code")} />
        </Field>
        <Field
          label="Nome"
          htmlFor="product-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="product-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Descrição (opcional)" htmlFor="product-description">
          <Input id="product-description" {...register("description")} />
        </Field>
        <Field label="Categoria (opcional)" htmlFor="product-category">
          <Input id="product-category" {...register("category")} />
        </Field>
        <Field label="Unidade" htmlFor="product-unit">
          <Input id="product-unit" placeholder="unidade" {...register("unit")} />
        </Field>
        <Field
          label="Preço de referência"
          htmlFor="product-price"
          error={Boolean(errors.referencePrice)}
          help={errors.referencePrice?.message}
        >
          <Input
            id="product-price"
            inputMode="decimal"
            placeholder="0,00"
            error={Boolean(errors.referencePrice)}
            {...register("referencePrice")}
          />
        </Field>
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar produto"}
        </Button>
      </form>
    </Dialog>
  );
}
