import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { createProduct } from "../../api/products.js";
import { InputDeReais, Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { lerNumero } from "../../shared/numero.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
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
      const referencePrice = lerNumero(values.referencePrice);
      if (!Number.isFinite(referencePrice) || referencePrice < 0) {
        setError("Preço de referência inválido.");
        setSubmitting(false);
        return;
      }
      await criar((chave) =>
        createProduct(
          {
            code: values.code,
            name: values.name,
            description: values.description || undefined,
            category: values.category || undefined,
            unit: values.unit || undefined,
            referencePrice,
          },
          chave,
        ),
      );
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
    <FormDialog
      tamanho="longo"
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
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Grade>
          <Campo
            label="Código"
            htmlFor="product-code"
            largura="curto"
            error={Boolean(errors.code)}
            help={errors.code?.message}
          >
            <Input id="product-code" error={Boolean(errors.code)} {...register("code")} />
          </Campo>
          <Campo
            label="Nome"
            htmlFor="product-name"
            largura="metade"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="product-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          <Campo label="Unidade" htmlFor="product-unit" largura="curto">
            <Input id="product-unit" placeholder="unidade" {...register("unit")} />
          </Campo>
          <Campo label="Categoria (opcional)" htmlFor="product-category" largura="tres">
            <Input id="product-category" {...register("category")} />
          </Campo>
          <Campo
            label="Preço de referência"
            htmlFor="product-price"
            largura="curto"
            error={Boolean(errors.referencePrice)}
            help={errors.referencePrice?.message}
          >
            <InputDeReais
              id="product-price"
              inputMode="decimal"
              placeholder="0,00"
              error={Boolean(errors.referencePrice)}
              name="referencePrice"
              value={watch("referencePrice") ?? ""}
              onChange={(event) => setValue("referencePrice", event.target.value)}
            />
          </Campo>
          <Campo label="Descrição (opcional)" htmlFor="product-description" largura="inteiro">
            <Input id="product-description" {...register("description")} />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Criar produto" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </FormDialog>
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
