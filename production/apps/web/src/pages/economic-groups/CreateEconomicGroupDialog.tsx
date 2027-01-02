import { CampoDeFoto } from "../../shared/FotoDoCadastro.js";
import { useFotoNaCriacao } from "../../shared/useFotoNaCriacao.js";
import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { createEconomicGroup, type EconomicGroupDetailDto } from "../../api/economic-groups.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
  const criar = useChaveDeCriacao(open);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const foto = useFotoNaCriacao();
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
      foto.limpar();
    }
  }

  async function onSubmit(values: CreateGroupFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      await foto.conferir();
      const group = await criar((chave) =>
        createEconomicGroup(
          {
            name: values.name,
            sector: values.sector || undefined,
            classification: values.classification || undefined,
            potential: values.potential || undefined,
            summary: values.summary || undefined,
          },
          chave,
        ),
      );
      onCreated(group);
      const semFoto = await foto.enviar("economic-group", group.id);
      if (semFoto) setError(semFoto);
      else handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o grupo econômico.");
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
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover"
        >
          + Grupo econômico
        </button>
      }
      title="Novo grupo econômico"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Grade>
          <Campo
            label="Nome"
            htmlFor="group-name"
            largura="metade"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="group-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          <Campo label="Setor" htmlFor="group-sector" largura="metade">
            <Input id="group-sector" {...register("sector")} />
          </Campo>
          <Campo label="Classificação (opcional)" htmlFor="group-classification" largura="metade">
            <Input
              id="group-classification"
              placeholder="Ex.: Estratégico"
              {...register("classification")}
            />
          </Campo>
          <Campo label="Potencial" htmlFor="group-potential" largura="metade">
            <select
              id="group-potential"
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
          <Campo label="Resumo (opcional)" htmlFor="group-summary" largura="inteiro">
            <textarea
              id="group-summary"
              rows={3}
              className="border-border-strong bg-surface text-text"
              {...register("summary")}
            />
          </Campo>
          <div className="col-span-full min-w-0">
            <CampoDeFoto onEscolher={foto.setArquivo} />
          </div>
        </Grade>
        {error ? <InlineError message={error} /> : null}
        {foto.criadoSemFoto ? null : (
          <Acoes rotulo="Criar grupo" rotuloEnviando="Criando…" enviando={submitting} />
        )}
      </form>
    </FormDialog>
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
