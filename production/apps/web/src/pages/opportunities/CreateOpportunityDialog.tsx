import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import {
  createOpportunity,
  OPPORTUNITY_ORIGIN_LABEL,
  OPPORTUNITY_ORIGINS,
  type OpportunityDetailDto,
} from "../../api/opportunities.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import {
  DEAL_TYPE_LABEL,
  listPipelines,
  type DealType,
  type PipelineDto,
} from "../../api/pipelines.js";
import { CompanySearchField } from "./CompanySearchField.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";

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
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): diálogo via `radix-ui`
 * direto, classes Tailwind inline, sem o pacote compartilhado — mesma técnica de
 * `ConvertLeadDialog`/`CreatePersonDialog`.
 */
function CreateOpportunityDialogInterno({
  onCreated,
  triggerLabel = "+ Oportunidade",
}: CreateOpportunityDialogProps) {
  // CMCRM-018 (QA F4, 10/11/2026): `POST /opportunities` já é só-`business.write` no
  // servidor (`BusinessWriteGuard`) — até aqui o botão ficava ativo para o Visualizador,
  // que só descobria a recusa depois de preencher o formulário todo (mesmo padrão já
  // corrigido em `CreateCompanyDialog`).
  const { user } = useShellData();
  const podeEscrever = temCapacidade(user, "business.write");
  const escrita = useEscritaBloqueada();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});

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
    void listUsers({ eligibleOwner: true }).then(setUsers);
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
      setCustomFieldValues({});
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
        customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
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
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Trigger asChild>
        <button
          type="button"
          disabled={!podeEscrever || escrita.desabilitado}
          title={
            podeEscrever ? escrita.dica : "Seu perfil de acesso não escreve em dados comerciais"
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-brand-action"
        >
          {triggerLabel}
        </button>
      </RadixDialog.Trigger>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                Nova oportunidade
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            <RadixDialog.Description className="font-sans type-aux text-text-soft">
              Cria uma oportunidade real no CMCRM, na primeira etapa do pipeline padrão.
            </RadixDialog.Description>
            <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="opportunity-name" className="type-eyebrow text-text-soft">
                  Nome
                </label>
                <input
                  id="opportunity-name"
                  className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${errors.name ? "border-danger" : "border-border-strong"}`}
                  {...register("name")}
                />
                {errors.name ? (
                  <span className="font-sans type-aux text-danger">{errors.name.message}</span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="opportunity-company" className="type-eyebrow text-text-soft">
                  Empresa
                </label>
                <CompanySearchField
                  id="opportunity-company"
                  onSelect={(company) => {
                    setCompanyId(company.id);
                    setCompanyName(company.name);
                  }}
                />
                {companyName ? (
                  <p className="mt-1 font-sans type-aux text-text-muted">
                    Selecionada: {companyName}
                  </p>
                ) : null}
                {!companyId && error ? (
                  <span className="font-sans type-aux text-danger">Selecione uma empresa.</span>
                ) : null}
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="opportunity-value" className="type-eyebrow text-text-soft">
                  Valor (opcional)
                </label>
                <input
                  id="opportunity-value"
                  inputMode="decimal"
                  placeholder="0,00"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("value")}
                />
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="opportunity-owner" className="type-eyebrow text-text-soft">
                  Responsável (opcional)
                </label>
                <select
                  id="opportunity-owner"
                  value={watch("ownerUserId")}
                  onChange={(event) => setValue("ownerUserId", event.target.value)}
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                >
                  <option value="">Sem responsável</option>
                  {users.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="opportunity-deal-type" className="type-eyebrow text-text-soft">
                  Tipo de negócio
                </label>
                <select
                  id="opportunity-deal-type"
                  value={watch("dealType")}
                  onChange={(event) =>
                    setValue(
                      "dealType",
                      event.target.value as CreateOpportunityFormValues["dealType"],
                    )
                  }
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                >
                  {(Object.keys(DEAL_TYPE_LABEL) as DealType[]).map((key) => (
                    <option key={key} value={key}>
                      {DEAL_TYPE_LABEL[key]}
                    </option>
                  ))}
                </select>
                <span className="font-sans type-aux text-text-muted">{dealTypeHelp}</span>
              </div>
              <div className="flex max-w-80 flex-col gap-1.5">
                <label htmlFor="opportunity-origin" className="type-eyebrow text-text-soft">
                  Origem (opcional)
                </label>
                {/* CMCRM-014: lista fechada (D-LEGADO do dono, 08/11/2026) — era texto livre,
                    e "Indicacao"/"Indicação" viravam duas chaves na pizza de origem. */}
                <select
                  id="opportunity-origin"
                  className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
                  {...register("origin")}
                >
                  <option value="">Não informado</option>
                  {OPPORTUNITY_ORIGINS.map((value) => (
                    <option key={value} value={value}>
                      {OPPORTUNITY_ORIGIN_LABEL[value]}
                    </option>
                  ))}
                </select>
              </div>
              <CustomFieldsCreateFields
                entityType="opportunity"
                values={customFieldValues}
                onChange={(definitionId, value) =>
                  setCustomFieldValues((prev) => ({ ...prev, [definitionId]: value }))
                }
              />
              {error ? <InlineError message={error} /> : null}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting ? "Criando…" : "Criar oportunidade"}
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
export function CreateOpportunityDialog(
  props: ComponentProps<typeof CreateOpportunityDialogInterno>,
) {
  return (
    <ComEscrita>
      <CreateOpportunityDialogInterno {...props} />
    </ComEscrita>
  );
}
