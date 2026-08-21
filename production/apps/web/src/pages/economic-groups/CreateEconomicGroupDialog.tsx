import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { createEconomicGroup, type EconomicGroupDetailDto } from "../../api/economic-groups.js";

const POTENTIAL_OPTIONS = [
  { value: "alto", label: "Alto" },
  { value: "medio", label: "Médio" },
  { value: "baixo", label: "Baixo" },
];

const createGroupSchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  sector: z.string().optional(),
  classification: z.string().optional(),
  potential: z.string().optional(),
  summary: z.string().optional(),
});

type CreateGroupFormValues = z.infer<typeof createGroupSchema>;

export interface CreateEconomicGroupDialogProps {
  onCreated: (group: EconomicGroupDetailDto) => void;
}

/**
 * "+ Grupo econômico" real (doc 12 Fase 1) — objeto de primeira classe do doc 01 §7.4, sem
 * precedente de tela real de criação (o protótipo só tinha 1 grupo fixo, sem fluxo de
 * criação). Campos do formulário: subconjunto dos essenciais para começar (nome, setor,
 * classificação, potencial, resumo) — os demais (regiões, receita estimada, responsável,
 * riscos, notas, tags, última revisão, empresa controladora) ficam editáveis depois na
 * página de detalhe (`EditEconomicGroupDialog`), mesmo padrão de progressive disclosure já
 * usado por `CreateCompanyDialog`.
 */
export function CreateEconomicGroupDialog({ onCreated }: CreateEconomicGroupDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateGroupFormValues>({
    resolver: zodResolver(createGroupSchema),
    defaultValues: { name: "", sector: "", classification: "", potential: "medio", summary: "" },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: CreateGroupFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const group = await createEconomicGroup({
        name: values.name,
        sector: values.sector || undefined,
        classification: values.classification || undefined,
        potential: values.potential || undefined,
        summary: values.summary || undefined,
      });
      onCreated(group);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o grupo econômico.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          + Grupo econômico
        </Button>
      }
      title="Novo grupo econômico"
      description="Cria um grupo econômico real no CMCRM (doc 01 §7.4)."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="group-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="group-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Setor" htmlFor="group-sector">
          <Input id="group-sector" {...register("sector")} />
        </Field>
        <Field label="Classificação (opcional)" htmlFor="group-classification">
          <Input
            id="group-classification"
            placeholder="Ex.: Estratégico"
            {...register("classification")}
          />
        </Field>
        <Field label="Potencial" htmlFor="group-potential">
          <Select
            id="group-potential"
            value={watch("potential")}
            onValueChange={(value) => setValue("potential", value)}
            options={POTENTIAL_OPTIONS}
          />
        </Field>
        <Field label="Resumo (opcional)" htmlFor="group-summary">
          <textarea
            id="group-summary"
            rows={3}
            className="rounded-ds border border-border bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent focus:outline-none"
            {...register("summary")}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar grupo"}
        </Button>
      </form>
    </Dialog>
  );
}
