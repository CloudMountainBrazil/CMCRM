import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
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
import { Acoes, Campo, FormDialog, Input, InputDeReais, Secao } from "../../shared/Formulario.js";
import {
  AvisoSemVertical,
  catalogoVazio,
  SEM_ESCOLHA,
  useVerticals,
  VerticalFields,
} from "../../shared/VerticalFields.js";
import { CompanySearchField } from "./CompanySearchField.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";
import { useAbertura, type AberturaControlada } from "../../shared/useAbertura.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { lerNumero } from "../../shared/numero.js";

const createOpportunitySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  value: z.string().optional(),
  ownerUserId: z.string().optional(),
  origin: z.string().optional(),
  /** Doc 14 Fase 5 escopo 2 (D19) — é o campo que escolhe o pipeline de destino. */
  dealType: z.enum(["nova_venda", "renovacao", "expansao"]),
});

type CreateOpportunityFormValues = z.infer<typeof createOpportunitySchema>;

export interface CreateOpportunityDialogProps extends AberturaControlada {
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
  aberto,
  aoMudarAbertura,
}: CreateOpportunityDialogProps) {
  // CMCRM-018 (QA F4, 10/11/2026): `POST /opportunities` já é só-`business.write` no
  // servidor (`BusinessWriteGuard`) — até aqui o botão ficava ativo para o Visualizador,
  // que só descobria a recusa depois de preencher o formulário todo (mesmo padrão já
  // corrigido em `CreateCompanyDialog`).
  const { user } = useShellData();
  const podeEscrever = temCapacidade(user, "business.write");
  const escrita = useEscritaBloqueada();
  const { open, setOpen, controlado } = useAbertura({ aberto, aoMudarAbertura });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});

  const [vertical, setVertical] = useState(SEM_ESCOLHA);
  const { verticals, falhou: verticaisFalharam } = useVerticals(open);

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
      setVertical(SEM_ESCOLHA);
    }
  }

  async function onSubmit(values: CreateOpportunityFormValues) {
    if (!companyId) {
      setError("Selecione uma empresa.");
      return;
    }
    if (values.value && Number.isNaN(lerNumero(values.value))) {
      setError("Valor inválido. Use o formato 1.234,56.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const parsedValue = values.value?.trim() ? lerNumero(values.value) : undefined;
      const opportunity = await createOpportunity({
        name: values.name,
        companyId,
        dealType: values.dealType,
        verticalId: vertical.verticalId || undefined,
        subverticalId: vertical.subverticalId || undefined,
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
    <FormDialog
      trigger={
        controlado ? undefined : (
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
        )
      }
      title="Nova oportunidade"
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Secao titulo="Negócio">
          <Campo
            label="Nome"
            htmlFor="opportunity-name"
            largura="metade"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="opportunity-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          <Campo
            label="Empresa"
            htmlFor="opportunity-company"
            largura="metade"
            error={!companyId && Boolean(error)}
            help={
              companyName
                ? `Selecionada: ${companyName}`
                : !companyId && error
                  ? "Selecione uma empresa."
                  : undefined
            }
          >
            <CompanySearchField
              id="opportunity-company"
              onSelect={(company) => {
                setCompanyId(company.id);
                setCompanyName(company.name);
              }}
            />
          </Campo>
          <VerticalFields
            idPrefix="opportunity"
            verticals={verticals}
            falhou={verticaisFalharam}
            value={vertical}
            onChange={setVertical}
            opcional
          />
          <Campo label="Valor (opcional)" htmlFor="opportunity-value" largura="curto">
            <InputDeReais
              id="opportunity-value"
              placeholder="0,00"
              name="value"
              value={watch("value") ?? ""}
              onChange={(event) => setValue("value", event.target.value)}
            />
          </Campo>
          <Campo
            label="Tipo de negócio"
            htmlFor="opportunity-deal-type"
            largura="curto"
            help={dealTypeHelp}
          >
            <select
              id="opportunity-deal-type"
              value={watch("dealType")}
              onChange={(event) =>
                setValue("dealType", event.target.value as CreateOpportunityFormValues["dealType"])
              }
              className="border-border-strong bg-surface text-text"
            >
              {(Object.keys(DEAL_TYPE_LABEL) as DealType[]).map((key) => (
                <option key={key} value={key}>
                  {DEAL_TYPE_LABEL[key]}
                </option>
              ))}
            </select>
          </Campo>
          <CustomFieldsCreateFields
            entityType="opportunity"
            values={customFieldValues}
            onChange={(definitionId, value) =>
              setCustomFieldValues((prev) => ({ ...prev, [definitionId]: value }))
            }
          />
        </Secao>
        {catalogoVazio(verticals) ? <AvisoSemVertical /> : null}
        <Secao titulo="Responsável e origem">
          <Campo label="Responsável (opcional)" htmlFor="opportunity-owner" largura="curto">
            <select
              id="opportunity-owner"
              value={watch("ownerUserId")}
              onChange={(event) => setValue("ownerUserId", event.target.value)}
              className="border-border-strong bg-surface text-text"
            >
              <option value="">Sem responsável</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Origem (opcional)" htmlFor="opportunity-origin" largura="curto">
            {/* CMCRM-014: lista fechada (D-LEGADO do dono, 08/11/2026) — era texto livre,
                e "Indicacao"/"Indicação" viravam duas chaves na pizza de origem. */}
            <select
              id="opportunity-origin"
              className="border-border-strong bg-surface text-text"
              {...register("origin")}
            >
              <option value="">Não informado</option>
              {OPPORTUNITY_ORIGINS.map((value) => (
                <option key={value} value={value}>
                  {OPPORTUNITY_ORIGIN_LABEL[value]}
                </option>
              ))}
            </select>
          </Campo>
        </Secao>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Criar oportunidade" rotuloEnviando="Criando…" enviando={submitting} />
      </form>
    </FormDialog>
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
