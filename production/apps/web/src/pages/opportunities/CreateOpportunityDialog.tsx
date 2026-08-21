import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Dialog, Field, Input, Select } from "design-system";
import { ApiError } from "../../api/client.js";
import { createOpportunity, type OpportunityDetailDto } from "../../api/opportunities.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import {
  DEAL_TYPE_LABEL,
  listPipelines,
  type DealType,
  type PipelineDto,
} from "../../api/pipelines.js";
import { CompanySearchField } from "./CompanySearchField.js";

const createOpportunitySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  value: z.string().optional(),
  ownerUserId: z.string().optional(),
  origin: z.string().optional(),
  /** Doc 14 Fase 5 escopo 2 (D19) — é o campo que escolhe o pipeline de destino. */
  dealType: z.enum(["nova_venda", "renovacao", "expansao"]),
});

type CreateOpportunityFormValues = z.infer<typeof createOpportunitySchema>;

export interface CreateOpportunityDialogProps {
  /** Rótulo do gatilho. O estado vazio da lista reusa este mesmo diálogo com outro rótulo. */
  triggerLabel?: string;
  onCreated: (opportunity: OpportunityDetailDto) => void;
}

/**
 * "+ Oportunidade" real (Fase 3, doc 10 §3) — no protótipo este botão só disparava um
 * toast "fora do escopo"; aqui cria de verdade via `POST /opportunities`, mesmo padrão de
 * dialog real já usado por `CreateCompanyDialog`/`CreatePersonDialog`.
 *
 * **Doc 14 Fase 5 (escopo 2, D19)**: `pipelineId`/`stageId` continuam não sendo pedidos, mas o
 * destino deixou de ser "sempre o pipeline padrão" — quem escolhe é o **tipo de negócio**. Uma
 * renovação cai no pipeline de renovação, se a organização tiver um. Se não tiver, cai no
 * padrão, e a tela avisa em vez de fingir que roteou.
 */
export function CreateOpportunityDialog({
  onCreated,
  triggerLabel = "+ Oportunidade",
}: CreateOpportunityDialogProps) {
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<CreateOpportunityFormValues>({
    resolver: zodResolver(createOpportunitySchema),
    defaultValues: { name: "", value: "", ownerUserId: "", origin: "", dealType: "nova_venda" },
  });

  useEffect(() => {
    if (!open) return;
    void listUsers().then(setUsers);
    void listPipelines().then(setPipelines);
  }, [open]);

  /**
   * Honestidade sobre o roteamento (doc 14 §1.2 princípio 5): se a organização não tem pipeline
   * para o tipo escolhido, a oportunidade cai no padrão — e o usuário precisa saber disso ANTES
   * de salvar, não descobrir depois procurando o negócio no funil errado.
   */
  const selectedDealType = watch("dealType");
  const routedPipeline = pipelines.find((pipeline) => pipeline.dealType === selectedDealType);
  const fallbackPipeline = pipelines.find((pipeline) => pipeline.isDefault);
  const dealTypeHelp = routedPipeline
    ? `Vai para o pipeline "${routedPipeline.name}".`
    : fallbackPipeline
      ? `Nenhum pipeline atende ${DEAL_TYPE_LABEL[selectedDealType]} — vai para "${fallbackPipeline.name}" (padrão). Um administrador pode atribuir o tipo a um pipeline em Administração.`
      : "Nenhum pipeline configurado nesta organização.";

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
      setCompanyId(null);
      setCompanyName(null);
    }
  }

  async function onSubmit(values: CreateOpportunityFormValues) {
    if (!companyId) {
      setError("Selecione uma empresa.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const parsedValue = values.value?.trim() ? Number(values.value.replace(",", ".")) : undefined;
      const opportunity = await createOpportunity({
        name: values.name,
        companyId,
        dealType: values.dealType,
        ownerUserId: values.ownerUserId || undefined,
        origin: values.origin || undefined,
        value: parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
      });
      onCreated(opportunity);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a oportunidade.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <Button type="button" variant="primary">
          {triggerLabel}
        </Button>
      }
      title="Nova oportunidade"
      description="Cria uma oportunidade real no CMCRM, na primeira etapa do pipeline padrão."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="opportunity-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="opportunity-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Empresa" htmlFor="opportunity-company" error={!companyId && Boolean(error)}>
          <CompanySearchField
            id="opportunity-company"
            onSelect={(company) => {
              setCompanyId(company.id);
              setCompanyName(company.name);
            }}
          />
          {companyName ? (
            <p className="mt-1 font-sans text-[11px] text-text-muted">Selecionada: {companyName}</p>
          ) : null}
        </Field>
        <Field label="Valor (opcional)" htmlFor="opportunity-value">
          <Input
            id="opportunity-value"
            inputMode="decimal"
            placeholder="0,00"
            {...register("value")}
          />
        </Field>
        <Field label="Responsável (opcional)" htmlFor="opportunity-owner">
          <Select
            id="opportunity-owner"
            value={watch("ownerUserId")}
            onValueChange={(value) => setValue("ownerUserId", value)}
            placeholder="Sem responsável"
            options={users.map((user) => ({ value: user.id, label: user.name }))}
          />
        </Field>
        <Field label="Tipo de negócio" htmlFor="opportunity-deal-type" help={dealTypeHelp}>
          <Select
            id="opportunity-deal-type"
            value={watch("dealType")}
            onValueChange={(value) =>
              setValue("dealType", value as CreateOpportunityFormValues["dealType"])
            }
            options={(Object.keys(DEAL_TYPE_LABEL) as DealType[]).map((key) => ({
              value: key,
              label: DEAL_TYPE_LABEL[key],
            }))}
          />
        </Field>
        <Field label="Origem (opcional)" htmlFor="opportunity-origin">
          <Input
            id="opportunity-origin"
            placeholder="Ex.: Indicação, WhatsApp…"
            {...register("origin")}
          />
        </Field>
        {error ? <InlineError message={error} /> : null}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Criando…" : "Criar oportunidade"}
        </Button>
      </form>
    </Dialog>
  );
}
