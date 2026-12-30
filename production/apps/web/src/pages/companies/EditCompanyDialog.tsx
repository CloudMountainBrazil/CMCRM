import { FotoDoCadastro } from "../../shared/FotoDoCadastro.js";
import { InlineError } from "../../shared/InlineError.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { forwardRef, useEffect, useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import { updateCompany, type CompanyDetailDto } from "../../api/companies.js";
import { listEconomicGroups, type EconomicGroupListItemDto } from "../../api/economic-groups.js";
import {
  Acoes,
  Campo,
  FormDialog,
  Input,
  InputDeCnpj,
  Secao,
  Selecao,
  type SelecaoProps,
} from "../../shared/Formulario.js";
import { OwnerSelect } from "../../shared/OwnerSelect.js";
import { useOwnerUsers } from "../../shared/useOwnerUsers.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";

const CIRCLE_PATH =
  "M 9 1 C 13.418 1 17 4.582 17 9 C 17 13.418 13.418 17 9 17 C 4.582 17 1 13.418 1 9 C 1 4.582 4.582 1 9 1 Z";
const CIRCLE_LENGTH = 50.27; // 2·π·8, raio do círculo reconstruído
const CHECK_LENGTH = 22;
const CHECK_HIDDEN_OFFSET = 66;
const CHECK_VISIBLE_OFFSET = 42;

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "size">;

/**
 * Checkbox animado — porta de `Checkbox.tsx` do pacote compartilhado, não-controlado como o
 * original (o `register` do react-hook-form passa `onChange`/`onBlur`/`name`/`ref`, nunca
 * `checked`). O alvo de toque segue 24×24 (`-inset-[3px]` sobre o desenho de 18×18, WCAG 2.5.8).
 */
const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { id, className, disabled, checked, defaultChecked, onChange, ...props },
  ref,
) {
  const [internalChecked, setInternalChecked] = useState(Boolean(defaultChecked));
  const isControlled = checked !== undefined;
  const isChecked = isControlled ? Boolean(checked) : internalChecked;

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    if (!isControlled) setInternalChecked(event.target.checked);
    onChange?.(event);
  }

  return (
    <span
      className={`group relative inline-flex h-[18px] w-[18px] flex-shrink-0 ${className ?? ""}`}
    >
      <input
        ref={ref}
        id={id}
        type="checkbox"
        disabled={disabled}
        checked={isControlled ? checked : undefined}
        defaultChecked={!isControlled ? defaultChecked : undefined}
        onChange={handleChange}
        className="absolute -inset-[3px] z-[2] cursor-pointer opacity-0 disabled:cursor-not-allowed"
        {...props}
      />
      <span
        className={`pointer-events-none absolute inset-0 flex items-center justify-center rounded-full ${disabled ? "opacity-45" : ""}`}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          aria-hidden="true"
          className={`relative z-[1] fill-none [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.5px] transition-colors ${isChecked ? "stroke-accent" : "stroke-border-strong group-hover:stroke-accent"}`}
        >
          <path
            d={CIRCLE_PATH}
            style={{
              strokeDasharray: CIRCLE_LENGTH,
              strokeDashoffset: isChecked ? CIRCLE_LENGTH : 0,
              transition: "stroke-dashoffset 0.3s linear",
            }}
          />
          <polyline
            points="1 9 7 14 15 4"
            style={{
              strokeDasharray: CHECK_LENGTH,
              strokeDashoffset: isChecked ? CHECK_VISIBLE_OFFSET : CHECK_HIDDEN_OFFSET,
              transition: isChecked
                ? "stroke-dashoffset 0.2s linear 0.15s"
                : "stroke-dashoffset 0.2s linear",
            }}
          />
        </svg>
      </span>
    </span>
  );
});

const TYPE_OPTIONS = [
  { value: "prospect", label: "Prospecto" },
  { value: "cliente", label: "Cliente" },
  { value: "parceiro", label: "Parceiro" },
  { value: "distribuidor", label: "Distribuidor" },
  { value: "integrador", label: "Integrador" },
  { value: "fornecedor", label: "Fornecedor" },
  { value: "concorrente", label: "Concorrente" },
  { value: "orgao-publico", label: "Órgão público" },
];

/** Radix Select não aceita item com `value=""` — sentinela para "sem grupo" (Feedback 12/10). */
const NO_ECONOMIC_GROUP_VALUE = "__sem-grupo__";

const MOTIVO_SEM_REASSIGN =
  "Esta conta já tem responsável e seu perfil de acesso não pode trocá-lo (permissão: trocar o responsável de uma conta que já tem responsável).";

const editCompanySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  sector: z.string().optional(),
  segment: z.string().optional(),
  type: z.string().optional(),
  taxId: z.string().optional(),
  domain: z.string().optional(),
  origin: z.string().optional(),
  relationshipStatus: z.string().optional(),
  nextAction: z.string().optional(),
  economicGroupId: z.string().optional(),
  /** ES1 — `null` = sem responsável. Só vai ao backend se diferir do dono que a conta tem. */
  ownerUserId: z.string().nullable().optional(),
  isStrategic: z.boolean().optional(),
});

type EditCompanyFormValues = z.infer<typeof editCompanySchema>;

export interface EditCompanyDialogProps {
  company: CompanyDetailDto;
  onUpdated: (company: CompanyDetailDto) => void;
  /**
   * F03 (doc 21) — abertura controlada de fora, para que o card de enriquecimento possa
   * mandar quem não tem CNPJ direto ao campo que o cadastra. Omitido, o diálogo continua
   * abrindo só pelo próprio botão "Editar", como sempre.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Feedback 12/10: quando o lapis veio do card "Proximos passos", abre ja com o foco no
   * campo `nextAction` em vez do topo do formulario. */
  initialFocus?: "nextAction";
}

/** "Editar" real (Fase 2) — no protótipo (Gate D) este botão só abria um toast "fora do escopo deste protótipo". */
/** R2-09: marcar dispara a análise sozinha; o custo máximo aparece junto da marca. */
function CustoDaContaEstrategica() {
  const custo = useCustoDeIa("agente:inteligencia-conta");
  return <AvisoDeCustoDeIa custo={custo}>Vale para a análise da conta.</AvisoDeCustoDeIa>;
}

export function EditCompanyDialog({
  company,
  onUpdated,
  open: openProp,
  onOpenChange: onOpenChangeProp,
  initialFocus,
}: EditCompanyDialogProps) {
  const [openInterno, setOpenInterno] = useState(false);
  const open = openProp ?? openInterno;
  const setOpen = onOpenChangeProp ?? setOpenInterno;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [groups, setGroups] = useState<EconomicGroupListItemDto[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const { user } = useShellData();
  const { users: ownerUsers, loading: ownersLoading, erro: ownersError } = useOwnerUsers(open);
  // ES1: sem `companies.owner.reassign`, quem já tem responsável não pode ser trocado nem limpo
  // (o backend responde 403); atribuir a conta SEM dono continua livre para quem escreve.
  const donoTravado =
    company.ownerUserId !== null && !temCapacidade(user, "companies.owner.reassign");
  let donoHelp: string | undefined;
  if (donoTravado) donoHelp = MOTIVO_SEM_REASSIGN;
  else if (ownersError) donoHelp = ownersError;
  else if (ownersLoading) donoHelp = "Carregando usuários…";
  const groupOptions: SelecaoProps["options"] = [
    { value: NO_ECONOMIC_GROUP_VALUE, label: "Sem grupo" },
    ...groups.map((group) => ({ value: group.id, label: group.name })),
  ];
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors },
  } = useForm<EditCompanyFormValues>({
    resolver: zodResolver(editCompanySchema),
    defaultValues: {
      name: company.name,
      sector: company.sector,
      segment: company.segment ?? "",
      type: company.type,
      taxId: company.taxId ?? "",
      domain: company.domain ?? "",
      origin: company.origin ?? "",
      relationshipStatus: company.relationshipStatus,
      nextAction: company.nextAction ?? "",
      economicGroupId: company.economicGroupId ?? NO_ECONOMIC_GROUP_VALUE,
      ownerUserId: company.ownerUserId,
      isStrategic: company.isStrategic,
    },
  });

  /** Lista só busca com o diálogo aberto — mesmo gatilho de `CreateOpportunityDialog`. */
  useEffect(() => {
    if (!open) return;
    // O `defaultValues` do formulário é de quando ele montou; depois de salvar, a conta mudou.
    setValue("ownerUserId", company.ownerUserId);
    setGroupsLoading(true);
    setGroupsError(null);
    listEconomicGroups()
      .then(setGroups)
      .catch(() => setGroupsError("Não foi possível carregar os grupos econômicos."))
      .finally(() => setGroupsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recarrega ao ABRIR; `company`/`setValue` não devem refazer a busca.
  }, [open]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
    }
  }

  async function onSubmit(values: EditCompanyFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const updated = await updateCompany(company.id, {
        name: values.name,
        sector: values.sector,
        segment: values.segment,
        type: values.type,
        // CRM-CNPJ: campo esvaziado APAGA o CNPJ (`null`); `|| undefined` o tirava do corpo e
        // o PATCH respondia 200 sem mudar nada.
        taxId: values.taxId?.trim() ? values.taxId : null,
        domain: values.domain,
        origin: values.origin,
        relationshipStatus: values.relationshipStatus,
        nextAction: values.nextAction,
        economicGroupId:
          values.economicGroupId === NO_ECONOMIC_GROUP_VALUE ? null : values.economicGroupId,
        // ES1: só envia o dono quando mudou — editar outro campo de conta cujo dono ficou
        // inativo não pode revalidá-lo nem exigir `reassign`.
        ...((values.ownerUserId ?? null) === company.ownerUserId
          ? {}
          : { ownerUserId: values.ownerUserId ?? null }),
        isStrategic: values.isStrategic,
      });
      onUpdated(updated);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a empresa.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
        >
          Editar
        </button>
      }
      title={`Editar ${company.name}`}
      tamanho="longo"
      open={open}
      onOpenChange={handleOpenChange}
      initialFocusId={initialFocus === "nextAction" ? "edit-company-next" : "edit-company-name"}
    >
      <form className="flex flex-col gap-4" noValidate onSubmit={handleSubmit(onSubmit)}>
        <FotoDoCadastro tipo="company" id={company.id} nome={company.name} editar />
        <Secao titulo="Identificação">
          <Campo label="CNPJ (opcional)" htmlFor="edit-company-taxid" largura="curto">
            <InputDeCnpj
              id="edit-company-taxid"
              name="taxId"
              value={watch("taxId") ?? ""}
              onChange={(event) => setValue("taxId", event.target.value)}
            />
          </Campo>
          <Campo label="Origem (opcional)" htmlFor="edit-company-origin" largura="curto">
            <Input id="edit-company-origin" {...register("origin")} />
          </Campo>
          <Campo
            label="Nome"
            htmlFor="edit-company-name"
            largura="largo"
            error={Boolean(errors.name)}
            help={errors.name?.message}
          >
            <Input id="edit-company-name" error={Boolean(errors.name)} {...register("name")} />
          </Campo>
          <Campo label="Domínio (opcional)" htmlFor="edit-company-domain">
            <Input id="edit-company-domain" {...register("domain")} />
          </Campo>
          <Campo
            label="Grupo econômico (opcional)"
            htmlFor="edit-company-group"
            help={groupsError ?? (groupsLoading ? "Carregando grupos…" : undefined)}
            error={Boolean(groupsError)}
          >
            <Selecao
              id="edit-company-group"
              value={watch("economicGroupId")}
              onValueChange={(value) => setValue("economicGroupId", value)}
              options={groupOptions}
            />
          </Campo>
        </Secao>
        <Secao titulo="Classificação">
          <Campo label="Tipo" htmlFor="edit-company-type" largura="medio">
            <Selecao
              id="edit-company-type"
              value={watch("type")}
              onValueChange={(value) => setValue("type", value)}
              options={TYPE_OPTIONS}
            />
          </Campo>
          <Campo label="Segmento (opcional)" htmlFor="edit-company-segment" largura="medio">
            <Input id="edit-company-segment" {...register("segment")} />
          </Campo>
          <Campo label="Setor" htmlFor="edit-company-sector" largura="largo">
            <Input id="edit-company-sector" {...register("sector")} />
          </Campo>
        </Secao>
        <Secao titulo="Relacionamento">
          <Campo label="Status do relacionamento" htmlFor="edit-company-status">
            <Input id="edit-company-status" {...register("relationshipStatus")} />
          </Campo>
          <Campo
            label="Responsável"
            htmlFor="edit-company-owner"
            help={donoHelp}
            error={Boolean(ownersError)}
          >
            <OwnerSelect
              id="edit-company-owner"
              value={watch("ownerUserId") ?? null}
              onChange={(next) => setValue("ownerUserId", next)}
              users={ownerUsers}
              currentOwner={
                company.ownerUserId && company.ownerName
                  ? { id: company.ownerUserId, name: company.ownerName }
                  : null
              }
              allowUnassigned
              disabled={donoTravado}
              disabledReason={donoTravado ? MOTIVO_SEM_REASSIGN : undefined}
              className="w-full"
            />
          </Campo>
          <Campo label="Próxima ação (opcional)" htmlFor="edit-company-next" largura="inteiro">
            <Input id="edit-company-next" {...register("nextAction")} />
          </Campo>
          <label
            htmlFor="edit-company-strategic"
            data-largura="inteiro"
            className="flex cursor-pointer items-center gap-2 py-1"
          >
            <Checkbox id="edit-company-strategic" {...register("isStrategic")} />
            <span className="font-sans type-aux text-text">
              Conta estratégica
              <span className="ml-1 text-text-muted">
                (ao marcar, o sistema busca contatos e analisa a conta com IA)
              </span>
            </span>
          </label>
          <CustoDaContaEstrategica />
        </Secao>
        {error ? <InlineError message={error} /> : null}
        <Acoes rotulo="Salvar alterações" enviando={submitting} />
      </form>
    </FormDialog>
  );
}
