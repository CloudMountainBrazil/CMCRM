import { InlineError } from "../../shared/InlineError.js";
import {
  forwardRef,
  useEffect,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import { updateCompany, type CompanyDetailDto } from "../../api/companies.js";
import { listEconomicGroups, type EconomicGroupListItemDto } from "../../api/economic-groups.js";
import { OwnerSelect } from "../../shared/OwnerSelect.js";
import { useOwnerUsers } from "../../shared/useOwnerUsers.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";

/*
 * Fecho da pasta Empresas (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline, sem o
 * pacote `design-system`. `Dialog`/`Field`/`Input`/`Select`/`Checkbox` duplicam a cópia local
 * já usada em `CreateCompanyDialog.tsx` — mesmo critério registrado ali, cada diálogo tem a
 * própria cópia em vez de um `ui.tsx` de Empresas.
 */

/** Rótulo do campo — escala de rótulo (texto curto, nunca a escala de seção). */
function Field({
  label,
  htmlFor,
  help,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  help?: string;
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-80 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
      {help ? (
        <span className={`font-sans type-aux ${error ? "text-danger" : "text-text-muted"}`}>
          {help}
        </span>
      ) : null}
    </div>
  );
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: boolean;
}

/** Campo de formulário — vocabulário E (`h-[34px] rounded-lg border border-border-strong`). */
function Input({ error, className, ...props }: InputProps) {
  return (
    <input
      className={`h-[34px] rounded-lg border bg-surface px-2.5 font-sans text-xs text-text focus:border-accent ${error ? "border-danger" : "border-border-strong"} ${className ?? ""}`}
      {...props}
    />
  );
}

interface SelectOption {
  value: string;
  label: string;
}

/** Select — mesma anatomia do `Select` do pacote compartilhado, `radix-ui` direto. */
function Select({
  id,
  value,
  onValueChange,
  options,
}: {
  id?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
}) {
  return (
    <RadixSelect.Root value={value} onValueChange={onValueChange}>
      <RadixSelect.Trigger
        id={id}
        className="flex h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text data-[placeholder]:text-text-muted focus:border-accent"
      >
        <RadixSelect.Value />
        <RadixSelect.Icon>
          <ChevronIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          className="z-50 overflow-hidden rounded-lg border border-border bg-surface font-sans text-xs text-text shadow-sm"
        >
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={option.value}
                value={option.value}
                className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 outline-none data-[highlighted]:bg-mist data-[state=checked]:font-semibold"
              >
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator>
                  <CheckIcon />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

function ChevronIcon() {
  return (
    <svg width="10" height="6" viewBox="0 0 10 6" fill="none" aria-hidden="true">
      <path
        d="M1 1L5 5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="10" height="8" viewBox="0 0 10 8" fill="none" aria-hidden="true">
      <path
        d="M1 4L3.5 6.5L9 1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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

interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Feedback 12/10 - id do campo a focar na abertura, quando o lapis veio de um card
   * especifico ("Proximos passos") em vez do botao "Editar" do cabecalho. */
  initialFocusId?: string;
  /** Feedback 12/10 (Origem + Grupo econômico no EditCompanyDialog) — largura por chamador,
   * sem mudar o padrão `max-w-[380px]` dos demais diálogos desta pasta. */
  contentClassName?: string;
}

/** Modal — vocabulário C, a única exceção ao raio de 8px (`rounded-xl shadow-2xl`). */
function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
  initialFocusId,
  contentClassName,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content
            className={`pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none ${contentClassName ?? "max-w-[380px]"}`}
            onOpenAutoFocus={(event) => {
              if (!initialFocusId) return;
              event.preventDefault();
              document.getElementById(initialFocusId)?.focus();
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <RadixDialog.Title className="font-sans text-xs font-semibold text-text">
                {title}
              </RadixDialog.Title>
              <RadixDialog.Close
                aria-label="Fechar"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-text-soft outline-none hover:bg-mist hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </RadixDialog.Close>
            </div>
            {description ? (
              <RadixDialog.Description className="font-sans type-aux text-text-soft">
                {description}
              </RadixDialog.Description>
            ) : null}
            {children}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

const TYPE_OPTIONS = [
  { value: "prospect", label: "Prospect" },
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
  const groupOptions: SelectOption[] = [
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
    <Dialog
      trigger={
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
        >
          Editar
        </button>
      }
      title={`Editar ${company.name}`}
      open={open}
      onOpenChange={handleOpenChange}
      initialFocusId={initialFocus === "nextAction" ? "edit-company-next" : undefined}
      contentClassName="max-w-[560px]"
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Nome"
          htmlFor="edit-company-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="edit-company-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tipo" htmlFor="edit-company-type">
            <Select
              id="edit-company-type"
              value={watch("type")}
              onValueChange={(value) => setValue("type", value)}
              options={TYPE_OPTIONS}
            />
          </Field>
          <Field label="Setor" htmlFor="edit-company-sector">
            <Input id="edit-company-sector" {...register("sector")} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Segmento (opcional)" htmlFor="edit-company-segment">
            <Input id="edit-company-segment" {...register("segment")} />
          </Field>
          <Field label="CNPJ (opcional)" htmlFor="edit-company-taxid">
            <Input id="edit-company-taxid" {...register("taxId")} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Domínio (opcional)" htmlFor="edit-company-domain">
            <Input id="edit-company-domain" {...register("domain")} />
          </Field>
          <Field label="Origem (opcional)" htmlFor="edit-company-origin">
            <Input id="edit-company-origin" {...register("origin")} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Status do relacionamento" htmlFor="edit-company-status">
            <Input id="edit-company-status" {...register("relationshipStatus")} />
          </Field>
          <Field label="Próxima ação (opcional)" htmlFor="edit-company-next">
            <Input id="edit-company-next" {...register("nextAction")} />
          </Field>
        </div>
        <Field
          label="Grupo econômico (opcional)"
          htmlFor="edit-company-group"
          help={groupsError ?? (groupsLoading ? "Carregando grupos…" : undefined)}
          error={Boolean(groupsError)}
        >
          <Select
            id="edit-company-group"
            value={watch("economicGroupId")}
            onValueChange={(value) => setValue("economicGroupId", value)}
            options={groupOptions}
          />
        </Field>
        <Field
          label="Dono (responsável)"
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
        </Field>
        <label
          htmlFor="edit-company-strategic"
          className="flex cursor-pointer items-center gap-2 py-1"
        >
          <Checkbox id="edit-company-strategic" {...register("isStrategic")} />
          <span className="font-sans type-aux text-text">
            Conta estratégica
            <span className="ml-1 text-text-muted">
              — marcar dispara enriquecimento automático real de contatos + análise de IA (doc 12
              Fase 16)
            </span>
          </span>
        </label>
        {error ? <InlineError message={error} /> : null}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitting ? "Salvando…" : "Salvar alterações"}
        </button>
      </form>
    </Dialog>
  );
}
