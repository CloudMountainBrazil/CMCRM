import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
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
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de
 * `CreateLeadDialog.tsx`.
 */
function CreateEconomicGroupDialogInterno({ onCreated }: CreateEconomicGroupDialogProps) {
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

  // CRM-AUD2: criar/editar exige `business.write` (BusinessWriteGuard no servidor).
  if (!podeEscrever) return null;

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover"
        >
          + Grupo econômico
        </button>
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                Novo grupo econômico
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            <RadixDialog.Description className="font-sans type-aux text-text-soft">
              Cria um grupo econômico real no CMCRM (doc 01 §7.4).
            </RadixDialog.Description>
            <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="group-name" className="type-eyebrow text-text-soft">
                  Nome
                </label>
                <input
                  id="group-name"
                  className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${errors.name ? "border-danger" : "border-border-strong"}`}
                  {...register("name")}
                />
                {errors.name ? (
                  <span className="font-sans type-aux text-danger">{errors.name.message}</span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="group-sector" className="type-eyebrow text-text-soft">
                  Setor
                </label>
                <input
                  id="group-sector"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("sector")}
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="group-classification" className="type-eyebrow text-text-soft">
                  Classificação (opcional)
                </label>
                <input
                  id="group-classification"
                  placeholder="Ex.: Estratégico"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("classification")}
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="group-potential" className="type-eyebrow text-text-soft">
                  Potencial
                </label>
                <select
                  id="group-potential"
                  value={watch("potential")}
                  onChange={(event) => setValue("potential", event.target.value)}
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                >
                  {POTENTIAL_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="group-summary" className="type-eyebrow text-text-soft">
                  Resumo (opcional)
                </label>
                <textarea
                  id="group-summary"
                  rows={3}
                  className="rounded-lg border border-border-strong bg-surface px-2.5 py-2 font-sans text-xs text-text focus:border-accent"
                  {...register("summary")}
                />
              </div>
              {error ? <InlineError message={error} /> : null}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting ? "Criando…" : "Criar grupo"}
              </button>
            </form>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateEconomicGroupDialog(
  props: ComponentProps<typeof CreateEconomicGroupDialogInterno>,
) {
  return (
    <ComEscrita>
      <CreateEconomicGroupDialogInterno {...props} />
    </ComEscrita>
  );
}
