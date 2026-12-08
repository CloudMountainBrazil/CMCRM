import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog, Field, Input } from "./ui.js";
import { ApiError } from "../../api/client.js";
import { createProduct } from "../../api/products.js";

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
 * "+ Produto" real (Fase 8, doc 10 S3) — o prototipo (`ProductsPage.tsx`) so listava o
 * catalogo, sem criacao; aqui cria de verdade via `POST /products`, mesmo padrao de dialog
 * real ja usado por `CreateCompanyDialog`/`CreateOpportunityDialog`.
 *
 * Fase 3 do refactor de interface: `Dialog`/`Field`/`Input` saem de `design-system` e passam
 * a ser os locais de `./ui.js`, classes Tailwind inline (doc VOCABULARIO-DE-CLASSES.md).
 */
function CreateProductDialogInterno({ onCreated }: CreateProductDialogProps) {
  const podeEscrever = usePodeEscrever();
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
      await createProduct({
        code: values.code,
        name: values.name,
        description: values.description || undefined,
        category: values.category || undefined,
        unit: values.unit || undefined,
        referencePrice,
      });
      onCreated();
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o produto.");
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
        <button
          type="button"
          disabled={escrita.desabilitado}
          title={escrita.dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          + Produto
        </button>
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
        {error ? <InlineError message={error} /> : null}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitting ? "Criando…" : "Criar produto"}
        </button>
      </form>
    </Dialog>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateProductDialog(props: ComponentProps<typeof CreateProductDialogInterno>) {
  return (
    <ComEscrita>
      <CreateProductDialogInterno {...props} />
    </ComEscrita>
  );
}
