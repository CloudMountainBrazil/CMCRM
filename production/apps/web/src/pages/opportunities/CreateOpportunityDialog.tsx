import { DraftSummary, OpportunityFromFile } from "./OpportunityFromFile.js";
import {
  saveDraftReview,
  confirmDraft,
  type OpportunityDraft,
} from "../../api/opportunity-drafts.js";
import { FileUp } from "lucide-react";
import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useWatch, useForm, type UseFormRegister } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { candidatosDoErro } from "../../api/licitacoes.js";
import { CandidatosDaLicitacao } from "../licitacoes/Identidade.js";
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
  escolhaPeloNome,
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
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

const createOpportunitySchema = z.object({
  name: z.string().trim().min(1, "Informe o nome.").max(500),
  description: z.string().optional(),
  deadline: z.string().optional(),
  expectedCloseDate: z.string().optional(),
  procurementModality: z.string().optional(),
  procurementSubtype: z.string().optional(),
  value: z.string().optional(),
  ownerUserId: z.string().optional(),
  origin: z.string().optional(),
  /** Doc 14 Fase 5 escopo 2 (D19) — é o campo que escolhe o pipeline de destino. */
  dealType: z.enum(["nova_venda", "renovacao", "expansao"]),
});

type CreateOpportunityFormValues = z.infer<typeof createOpportunitySchema>;
function pipelineHelp(pipelines: PipelineDto[], type: DealType) {
  const routed = pipelines.find((p) => p.dealType === type);
  if (routed) return `Vai para o pipeline "${routed.name}".`;
  const fallback = pipelines.find((p) => p.isDefault);
  if (!fallback) return "Nenhum pipeline configurado nesta organização.";
  return `Nenhum pipeline atende ${DEAL_TYPE_LABEL[type]}. O negócio vai para "${fallback.name}" (padrão). Um administrador pode atribuir o tipo a um pipeline em Administração.`;
}
function companyHint(name: string | null, id: string | null, error: string | null) {
  if (name) return `Empresa selecionada · ${name}`;
  if (!id && error) return "Selecione uma empresa.";
  return undefined;
}
function DraftFields({
  draft,
  register,
}: {
  draft: OpportunityDraft | null;
  register: UseFormRegister<CreateOpportunityFormValues>;
}) {
  if (!draft) return null;
  return (
    <Secao titulo="Dados do documento">
      <Campo label="Prazo para proposta" htmlFor="draft-deadline" largura="metade">
        <Input id="draft-deadline" type="date" {...register("deadline")} />
      </Campo>
      <Campo
        label="Previsão de fechamento"
        htmlFor="draft-close"
        largura="metade"
        help={
          draft.fields?.auctionDate
            ? "Sugerida pela data do pregão. Ajuste se necessário."
            : undefined
        }
      >
        <Input id="draft-close" type="date" {...register("expectedCloseDate")} />
      </Campo>
      <Campo label="Modalidade de compra" htmlFor="draft-mode" largura="metade">
        <Input id="draft-mode" maxLength={160} {...register("procurementModality")} />
      </Campo>
      <Campo label="Critério de julgamento" htmlFor="draft-rule" largura="metade">
        <Input id="draft-rule" maxLength={160} {...register("procurementSubtype")} />
      </Campo>
      <Campo label="Objeto e escopo" htmlFor="draft-description">
        <textarea
          id="draft-description"
          className="w-full rounded-lg border border-border bg-surface p-2 text-sm"
          maxLength={6000}
          rows={4}
          {...register("description")}
        />
      </Campo>
    </Secao>
  );
}
function SourceSelector({
  draft,
  onChoose,
}: {
  draft: OpportunityDraft | null;
  onChoose: () => void;
}) {
  if (draft) return <DraftSummary draft={draft} />;
  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-border bg-mist px-3 py-2 text-left text-accent hover:border-accent"
      onClick={onChoose}
    >
      <FileUp size={19} aria-hidden />
      <span className="flex flex-col">
        <strong className="text-sm">Preencher com arquivo</strong>
        <span className="type-aux text-text-muted">
          Enviar um edital ou pedido de cotação e retomar análises da IA
        </span>
      </span>
    </button>
  );
}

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
  const criar = useChaveDeCriacao(open);
  const [chooseFile, setChooseFile] = useState(false);
  const [draft, setDraft] = useState<OpportunityDraft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recusa, setRecusa] = useState<ReturnType<typeof candidatosDoErro>>(null);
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
    getValues,
    control,
    formState: { errors },
  } = useForm<CreateOpportunityFormValues>({
    resolver: zodResolver(createOpportunitySchema),
    defaultValues: { name: "", value: "", ownerUserId: "", origin: "", dealType: "nova_venda" },
  });
  const currentDealType = useWatch({ control, name: "dealType" });
  const currentValue = useWatch({ control, name: "value" });
  const currentOwnerUserId = useWatch({ control, name: "ownerUserId" });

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
  const selectedDealType = currentDealType;
  const dealTypeHelp = pipelineHelp(pipelines, selectedDealType);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setDraft(null);
      setChooseFile(false);
      reset();
      setError(null);
      setCompanyId(null);
      setCompanyName(null);
      setCustomFieldValues({});
      setVertical(SEM_ESCOLHA);
    }
  }

  function applyDraft(row: OpportunityDraft) {
    setError(null);
    setDraft(row);
    setChooseFile(false);
    const f = row.fields ?? {};
    const existing = getValues();
    reset(
      {
        ...existing,
        name: existing.name || f.name || "",
        value: existing.value || (f.value === undefined ? "" : String(f.value)),
        origin: existing.origin || "importacao",
        description: f.description ?? "",
        deadline: f.deadline ?? "",
        procurementModality: f.procurementModality ?? "",
        procurementSubtype: f.procurementSubtype ?? "",
        expectedCloseDate: f.auctionDate ?? "",
        ...row.review?.edits,
      },
      { keepDefaultValues: true },
    );
    setCompanyId(row.matchedCompany?.id ?? null);
    setCompanyName(row.matchedCompany?.name ?? null);
    if (!vertical.verticalId) setVertical(escolhaPeloNome(verticals ?? [], f));
  }

  async function saveReview() {
    if (!draft || submitting) return;
    const v = getValues();
    const edits = {
      name: v.name ?? "",
      description: v.description ?? "",
      value: v.value ?? "",
      deadline: v.deadline ?? "",
      expectedCloseDate: v.expectedCloseDate ?? "",
      procurementModality: v.procurementModality ?? "",
      procurementSubtype: v.procurementSubtype ?? "",
    };
    setSubmitting(true);
    setError(null);
    try {
      const saved = await saveDraftReview(draft, edits);
      setDraft((current) =>
        current?.id === draft.id
          ? { ...current, review: { version: saved.version, edits } }
          : current,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar revisão.");
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmit(values: CreateOpportunityFormValues, distinctFrom?: string[]) {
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
    setRecusa(null);
    try {
      const parsedValue = values.value?.trim() ? lerNumero(values.value) : undefined;
      const payload = {
        name: values.name,
        companyId,
        dealType: values.dealType,
        verticalId: vertical.verticalId || undefined,
        subverticalId: vertical.subverticalId || undefined,
        ownerUserId: values.ownerUserId || undefined,
        origin: values.origin || undefined,
        value: parsedValue !== undefined && Number.isFinite(parsedValue) ? parsedValue : undefined,
        customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
      };
      const opportunity = draft
        ? await criar((chave) =>
            confirmDraft(
              draft,
              {
                ...payload,
                description: values.description?.trim() || undefined,
                deadline: values.deadline || undefined,
                expectedCloseDate: values.expectedCloseDate || undefined,
                procurementModality: values.procurementModality?.trim() || undefined,
                procurementSubtype: values.procurementSubtype?.trim() || undefined,
              },
              distinctFrom,
              chave,
            ),
          )
        : await criar((chave) => createOpportunity(payload, chave));
      onCreated(opportunity);
      handleOpenChange(false);
    } catch (err) {
      setRecusa(candidatosDoErro(err));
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
      {chooseFile ? (
        <OpportunityFromFile onReview={applyDraft} onBack={() => setChooseFile(false)} />
      ) : (
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit((v) => onSubmit(v))}
        >
          <SourceSelector draft={draft} onChoose={() => setChooseFile(true)} />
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
              help={companyHint(companyName, companyId, error)}
            >
              <CompanySearchField
                key={draft?.id ?? "manual"}
                initialName={draft?.matchedCompany?.name}
                onDigitar={() => {
                  setCompanyId(null);
                  setCompanyName(null);
                }}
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
                value={currentValue ?? ""}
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
                value={currentDealType}
                onChange={(event) =>
                  setValue(
                    "dealType",
                    event.target.value as CreateOpportunityFormValues["dealType"],
                  )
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
                value={currentOwnerUserId}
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
          <DraftFields draft={draft} register={register} />
          {draft && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                className="rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm"
                type="button"
                disabled={submitting}
                onClick={() => void saveReview()}
              >
                Salvar revisão
              </button>
              <p role="status" className="text-xs text-text-soft">
                {draft.review ? "Revisão " + draft.review.version + " gravada. " : ""}Salva nome,
                valor, descrição, datas e modalidade. Confira os demais campos ao retomar.
              </p>
            </div>
          )}
          {error ? <InlineError message={error} /> : null}
          {recusa ? (
            <CandidatosDaLicitacao
              codigo={recusa.code}
              candidatos={recusa.candidates}
              saoOutras={() =>
                void handleSubmit((v) =>
                  onSubmit(
                    v,
                    recusa.candidates.map((c) => c.bidId),
                  ),
                )()
              }
            />
          ) : null}
          <Acoes
            rotulo={draft ? "Confirmar e criar oportunidade" : "Criar oportunidade"}
            rotuloEnviando="Criando…"
            enviando={submitting}
          />
        </form>
      )}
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
