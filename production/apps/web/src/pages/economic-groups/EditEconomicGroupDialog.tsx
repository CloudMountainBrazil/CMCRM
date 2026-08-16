import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { updateEconomicGroup, type EconomicGroupDetailDto } from "../../api/economic-groups.js";

const POTENTIAL_OPTIONS = [
  { value: "alto", label: "Alto" },
  { value: "medio", label: "Médio" },
  { value: "baixo", label: "Baixo" },
];

const editGroupSchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  sector: z.string().optional(),
  classification: z.string().optional(),
  potential: z.string().optional(),
  summary: z.string().optional(),
  notes: z.string().optional(),
});

type EditGroupFormValues = z.infer<typeof editGroupSchema>;

export interface EditEconomicGroupDialogProps {
  group: EconomicGroupDetailDto;
  onUpdated: (group: EconomicGroupDetailDto) => void;
}

export function EditEconomicGroupDialog({ group, onUpdated }: EditEconomicGroupDialogProps) {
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
  } = useForm<EditGroupFormValues>({
    resolver: zodResolver(editGroupSchema),
    defaultValues: {
      name: group.name,
      sector: group.sector,
      classification: group.classification ?? "",
      potential: group.potential ?? "medio",
      summary: group.summary ?? "",
      notes: group.notes ?? "",
    },
  });

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: EditGroupFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const updated = await updateEconomicGroup(group.id, {
        name: values.name,
        sector: values.sector,
        classification: values.classification || undefined,
        potential: values.potential || undefined,
        summary: values.summary || undefined,
        notes: values.notes || undefined,
      });
      onUpdated(updated);
      handleOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Não foi possível salvar o grupo econômico.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="secondary">
          Editar
        </Button>
      }
      title={`Editar ${group.name}`}
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="edit-group-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="edit-group-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Setor" htmlFor="edit-group-sector">
          <Input id="edit-group-sector" {...register("sector")} />
        </Field>
        <Field label="Classificação (opcional)" htmlFor="edit-group-classification">
          <Input id="edit-group-classification" {...register("classification")} />
        </Field>
        <Field label="Potencial" htmlFor="edit-group-potential">
          <Select
            id="edit-group-potential"
            value={watch("potential")}
            onValueChange={(value) => setValue("potential", value)}
            options={POTENTIAL_OPTIONS}
          />
        </Field>
        <Field label="Resumo (opcional)" htmlFor="edit-group-summary">
          <textarea
            id="edit-group-summary"
            rows={3}
            className="rounded-ds border border-border bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent focus:outline-none"
            {...register("summary")}
          />
        </Field>
        <Field label="Notas (opcional)" htmlFor="edit-group-notes">
          <textarea
            id="edit-group-notes"
            rows={3}
            className="rounded-ds border border-border bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent focus:outline-none"
            {...register("notes")}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Salvando…" : "Salvar alterações"}
        </Button>
      </form>
    </Dialog>
  );
}
