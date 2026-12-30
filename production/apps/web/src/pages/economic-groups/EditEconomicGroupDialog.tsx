import { FotoDoCadastro } from "../../shared/FotoDoCadastro.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { updateEconomicGroup, type EconomicGroupDetailDto } from "../../api/economic-groups.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";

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

/**
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de
 * `CreateEconomicGroupDialog.tsx` nesta mesma pasta.
 */
export function EditEconomicGroupDialog({ group, onUpdated }: EditEconomicGroupDialogProps) {
  const podeEscrever = usePodeEscrever();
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
        classification: values.classification || null,
        potential: values.potential || null,
        summary: values.summary || null,
        notes: values.notes || null,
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

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <FormDialog
      tamanho="longo"
      trigger={
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
        >
          Editar
        </button>
      }
      title={`Editar ${group.name}`}
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <FotoDoCadastro tipo="economic-group" id={group.id} nome={group.name} editar />
        <Grade>
          <Campo
            label="Nome"
            htmlFor="edit-group-name"
            largura="metade"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="edit-group-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          <Campo label="Setor" htmlFor="edit-group-sector" largura="metade">
            <Input id="edit-group-sector" {...register("sector")} />
          </Campo>
          <Campo
            label="Classificação (opcional)"
            htmlFor="edit-group-classification"
            largura="metade"
          >
            <Input id="edit-group-classification" {...register("classification")} />
          </Campo>
          <Campo label="Potencial" htmlFor="edit-group-potential" largura="metade">
            <select
              id="edit-group-potential"
              value={watch("potential")}
              onChange={(event) => setValue("potential", event.target.value)}
              className="border-border-strong bg-surface text-text"
            >
              {POTENTIAL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Resumo (opcional)" htmlFor="edit-group-summary" largura="inteiro">
            <textarea
              id="edit-group-summary"
              rows={3}
              className="border-border-strong bg-surface text-text"
              {...register("summary")}
            />
          </Campo>
          <Campo label="Notas (opcional)" htmlFor="edit-group-notes" largura="inteiro">
            <textarea
              id="edit-group-notes"
              rows={3}
              className="border-border-strong bg-surface text-text"
              {...register("notes")}
            />
          </Campo>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar alterações" rotuloEnviando="Salvando…" enviando={submitting} />
      </form>
    </FormDialog>
  );
}
