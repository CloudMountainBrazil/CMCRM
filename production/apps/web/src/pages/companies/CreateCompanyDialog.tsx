import type { ComponentProps } from "react";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Dialog as RadixDialog, Select as RadixSelect } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import {
  analyzeCnpj,
  createCompany,
  createCompanyWithHoldingGroup,
  type CnpjAnalysisDto,
  type CompanyDetailDto,
} from "../../api/companies.js";
import { CnpjEnrichmentField } from "../../shared/CnpjEnrichmentField.js";
import {
  CustomFieldsCreateFields,
  type CustomFieldScalarValue,
} from "../../shared/CustomFieldsSection.js";
import { OwnerSelect } from "../../shared/OwnerSelect.js";
import { useOwnerUsers } from "../../shared/useOwnerUsers.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";

/*
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote `design-system` — mesma técnica já usada em `pages/products/ui.tsx`. `Dialog`/
 * `Field`/`Input`/`Select`/`Badge` ficam locais a este módulo (não promovidos a um `ui.tsx` de
 * Empresas: `EditCompanyDialog.tsx` precisa do mesmo conjunto e duplica a própria cópia, como
 * já fazem `CreateLeadDialog.tsx`/`CreatePersonDialog.tsx`/`CreateEconomicGroupDialog.tsx`).
 */

type BadgeVariant = "success" | "warning" | "inactive";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  inactive: "bg-inactive",
};

/** Selo — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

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

interface DialogProps {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Modal — vocabulário C, a única exceção ao raio de 8px (`rounded-xl shadow-2xl`). */
function Dialog({ trigger, title, description, children, open, onOpenChange }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-2xl outline-none">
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

const createCompanySchema = z.object({
  name: z.string().min(1, "Informe o nome."),
  legalName: z.string().optional(),
  tradeName: z.string().optional(),
  sector: z.string().optional(),
  segment: z.string().optional(),
  type: z.string().optional(),
  taxId: z.string().optional(),
  domain: z.string().optional(),
  relationshipStatus: z.string().optional(),
  /** ES1 — `null` = sem responsável (não envia `ownerUserId`; o backend grava nulo). */
  ownerUserId: z.string().nullable().optional(),
});

type CreateCompanyFormValues = z.infer<typeof createCompanySchema>;

export interface CreateCompanyDialogProps {
  /** Rótulo do gatilho. O estado vazio da lista reusa este mesmo diálogo com outro rótulo. */
  triggerLabel?: string;
  onCreated: (company: CompanyDetailDto) => void;
}

/**
 * Fase 4 do doc 19 — **o painel de vínculo econômico**, que é o que a fase entrega de novo
 * nesta tela. Ele mostra o que o dado público prova, com o nome das empresas envolvidas, e
 * só o caso da holding oferece uma ação. Cada linha corresponde a uma regra do entregável 3.
 */
function PainelDeVinculo({
  analysis,
  criarGrupo,
  onToggleCriarGrupo,
}: {
  analysis: CnpjAnalysisDto;
  criarGrupo: boolean;
  onToggleCriarGrupo: (value: boolean) => void;
}) {
  const rotulo: Record<CnpjAnalysisDto["verdict"], { texto: string; variante: BadgeVariant }> = {
    "mesma-empresa": { texto: "Mesma empresa", variante: "inactive" },
    "grupo-por-holding": { texto: "Grupo econômico", variante: "success" },
    "sem-grupo-socio-exterior": { texto: "Sem grupo", variante: "warning" },
    "sugestao-por-pessoa-fisica": { texto: "Sugestão", variante: "warning" },
    "sem-vinculo": { texto: "Sem vínculo", variante: "inactive" },
  };
  const { texto, variante } = rotulo[analysis.verdict];

  return (
    <div
      data-testid="painel-vinculo-economico"
      data-verdict={analysis.verdict}
      className="flex flex-col gap-2 rounded-lg border border-border bg-mist p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="type-card-title text-text">Vínculo econômico</p>
        <Badge variant={variante}>{texto}</Badge>
      </div>
      <p className="type-aux text-text-muted">{analysis.explanation}</p>

      {analysis.verdict === "grupo-por-holding" && analysis.holding ? (
        <label className="flex items-start gap-2 type-aux text-text">
          <input
            type="checkbox"
            checked={criarGrupo}
            onChange={(event) => onToggleCriarGrupo(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            Criar o grupo com{" "}
            <strong>{analysis.holding.legalName ?? analysis.holding.partnerName}</strong> como
            cabeça
            {analysis.holding.existingCompanyId
              ? " (a holding já está cadastrada e será reaproveitada)"
              : " (a holding também será cadastrada como empresa)"}
            .
          </span>
        </label>
      ) : null}

      {/*
        A sugestão por pessoa física NÃO ganha botão de propósito: sociedade entre pessoas não
        prova controle, e o entregável 3 é explícito em deixá-la "a confirmar por gente".
        Transformá-la num clique aqui a tornaria fato do CRM na prática.
      */}
      {analysis.personSuggestions.length > 0 ? (
        <ul className="flex flex-col gap-1 pl-4">
          {analysis.personSuggestions.map((suggestion) => (
            <li key={suggestion.partnerDocument} className="type-aux text-text-muted">
              {suggestion.partnerName} também é sócio de{" "}
              {suggestion.companies.map((company) => company.name).join(", ")}
            </li>
          ))}
        </ul>
      ) : null}

      {analysis.sameRootCompanies.length > 0 ? (
        <ul className="flex flex-col gap-1 pl-4">
          {analysis.sameRootCompanies.map((company) => (
            <li key={company.id} className="type-aux text-text-muted">
              {company.name} — {company.taxId ?? "sem CNPJ"}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * "+ Empresa" real (Fase 2, doc 10 §3) — no protótipo (Gate D) este botão só abria um toast
 * "fora do escopo"; aqui cria de verdade via `POST /companies`, mesmo padrão de dialog real
 * já usado por `InviteUserDialog` (Fase 1).
 *
 * ### O que a Fase 4 do doc 19 acrescentou
 *
 * A empresa passa a **nascer completa** a partir do CNPJ: a razão social vira o nome (quando
 * o campo ainda está vazio), o nome fantasia vira apelido, o CNAE vira setor — e o quadro de
 * sócios é analisado para dizer, ali mesmo, se aquele CNPJ pertence a um grupo econômico.
 *
 * O preenchimento **nunca sobrescreve o que a pessoa digitou**. É por isso que `onEnriched`
 * checa cada campo antes de escrever: quem digitou "Petrobras da região Sul" no nome não
 * quer ver isso virar "PETROLEO BRASILEIRO S A PETROBRAS" por ter preenchido o CNPJ depois.
 */
function CreateCompanyDialogInterno({
  onCreated,
  triggerLabel = "+ Empresa",
}: CreateCompanyDialogProps) {
  // U-CRMA-18 resto (QA F2, 08/11/2026): `POST /companies` já exige `business.write` no
  // servidor (`BusinessWriteGuard`) — até aqui o botão ficava ativo para quem não tem a
  // capacidade, que só descobria a recusa depois de preencher o formulário todo.
  const { user } = useShellData();
  const podeEscrever = temCapacidade(user, "business.write");
  const escrita = useEscritaBloqueada();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<CnpjAnalysisDto | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [criarGrupo, setCriarGrupo] = useState(true);
  const [customFieldValues, setCustomFieldValues] = useState<
    Record<string, CustomFieldScalarValue>
  >({});
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    getValues,
    watch,
    formState: { errors },
  } = useForm<CreateCompanyFormValues>({
    resolver: zodResolver(createCompanySchema),
    defaultValues: {
      name: "",
      legalName: "",
      tradeName: "",
      sector: "",
      segment: "",
      type: "prospect",
      taxId: "",
      domain: "",
      relationshipStatus: "",
      ownerUserId: null,
    },
  });
  const { users: ownerUsers, loading: ownersLoading, erro: ownersError } = useOwnerUsers(open);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      reset();
      setError(null);
      setAnalysis(null);
      setAnalysisError(null);
      setCriarGrupo(true);
      setCustomFieldValues({});
    }
  }

  /** Só preenche campo vazio — o que a pessoa digitou vence sempre o que a Receita devolve. */
  function preencherSeVazio(campo: keyof CreateCompanyFormValues, valor: string | null) {
    if (!valor) return;
    const atual = getValues(campo);
    if (typeof atual === "string" && atual.trim().length > 0) return;
    setValue(campo, valor);
  }

  async function onSubmit(values: CreateCompanyFormValues) {
    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        name: values.name,
        legalName: values.legalName || undefined,
        tradeName: values.tradeName || undefined,
        sector: values.sector || undefined,
        segment: values.segment || undefined,
        type: values.type || undefined,
        taxId: values.taxId || undefined,
        domain: values.domain || undefined,
        relationshipStatus: values.relationshipStatus || undefined,
        ownerUserId: values.ownerUserId || undefined,
        customFields: Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
      };

      const holding = analysis?.verdict === "grupo-por-holding" ? analysis.holding : null;
      const company =
        holding && criarGrupo
          ? (
              await createCompanyWithHoldingGroup({
                company: payload,
                holdingCnpj: holding.cnpjMatriz,
                holdingName: holding.legalName ?? undefined,
                groupName: `Grupo ${holding.legalName ?? holding.partnerName}`,
              })
            ).company
          : await createCompany(payload);

      onCreated(company);
      handleOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar a empresa.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      trigger={
        <button
          type="button"
          disabled={!podeEscrever || escrita.desabilitado}
          title={
            podeEscrever ? escrita.dica : "Seu perfil de acesso não escreve em dados comerciais"
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {triggerLabel}
        </button>
      }
      title="Nova empresa"
      description="Cria uma empresa real no CMCRM."
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        {/*
          O CNPJ vem PRIMEIRO porque é ele que preenche o resto: nome, razão social, apelido e
          setor saem da consulta. Enquanto ele estava no quinto campo, quem seguia o formulário
          na ordem digitava à mão tudo o que a Receita entregaria de graça.
        */}
        <CnpjEnrichmentField
          id="company-taxid"
          label="CNPJ (opcional)"
          value={watch("taxId") ?? ""}
          onChange={(value) => setValue("taxId", value)}
          onEnriched={(enrichment) => {
            /**
             * Entregável 4: a **razão social** é o nome, e o fantasia é o apelido. O nome só
             * é preenchido quando o campo está vazio (ver `preencherSeVazio`).
             */
            if (enrichment.legalName) setValue("legalName", enrichment.legalName);
            preencherSeVazio("name", enrichment.legalName);
            preencherSeVazio("tradeName", enrichment.tradeName);
            preencherSeVazio("sector", enrichment.cnaeDescription);

            setAnalysis(null);
            setAnalysisError(null);
            void analyzeCnpj(enrichment.cnpj)
              .then(setAnalysis)
              .catch((err: unknown) => {
                /**
                 * A análise é um extra: se ela falhar, o cadastro continua possível com o
                 * enriquecimento que já chegou. O erro aparece, em vez de sumir.
                 */
                setAnalysisError(
                  err instanceof ApiError
                    ? err.message
                    : "não foi possível analisar o vínculo econômico agora",
                );
              });
          }}
        />
        {analysisError ? <p className="type-aux text-danger">{analysisError}</p> : null}
        {analysis ? (
          <PainelDeVinculo
            analysis={analysis}
            criarGrupo={criarGrupo}
            onToggleCriarGrupo={setCriarGrupo}
          />
        ) : null}
        <Field
          label="Nome"
          htmlFor="company-name"
          error={Boolean(errors.name)}
          help={errors.name?.message}
        >
          <Input id="company-name" error={Boolean(errors.name)} {...register("name")} />
        </Field>
        <Field label="Tipo" htmlFor="company-type">
          <Select
            id="company-type"
            value={watch("type")}
            onValueChange={(value) => setValue("type", value)}
            options={TYPE_OPTIONS}
          />
        </Field>
        <Field label="Setor" htmlFor="company-sector">
          <Input id="company-sector" {...register("sector")} />
        </Field>
        <Field label="Segmento (opcional)" htmlFor="company-segment">
          <Input id="company-segment" {...register("segment")} />
        </Field>
        <Field label="Razão social (opcional)" htmlFor="company-legalname">
          <Input id="company-legalname" {...register("legalName")} />
        </Field>
        <Field label="Apelido / nome fantasia (opcional)" htmlFor="company-tradename">
          <Input id="company-tradename" {...register("tradeName")} />
        </Field>
        <Field label="Domínio (opcional)" htmlFor="company-domain">
          <Input id="company-domain" placeholder="empresa.com.br" {...register("domain")} />
        </Field>
        <Field label="Status do relacionamento (opcional)" htmlFor="company-status">
          <Input
            id="company-status"
            placeholder="Ex.: Em prospecção"
            {...register("relationshipStatus")}
          />
        </Field>
        <Field
          label="Dono (opcional)"
          htmlFor="company-owner"
          help={ownersError ?? (ownersLoading ? "Carregando usuários…" : undefined)}
          error={Boolean(ownersError)}
        >
          <OwnerSelect
            id="company-owner"
            value={watch("ownerUserId") ?? null}
            onChange={(next) => setValue("ownerUserId", next)}
            users={ownerUsers}
            allowUnassigned
            className="w-full"
          />
        </Field>
        <CustomFieldsCreateFields
          entityType="company"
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
          {submitting ? "Criando…" : "Criar empresa"}
        </button>
      </form>
    </Dialog>
  );
}

/**
 * CRM-FINAL1 D2: quem só lê (Visualizador) não vê o gatilho de criação em NENHUMA lista — a
 * decisão mora aqui, uma vez, e não em cada tela que monta o diálogo.
 */
export function CreateCompanyDialog(props: ComponentProps<typeof CreateCompanyDialogInterno>) {
  return (
    <ComEscrita>
      <CreateCompanyDialogInterno {...props} />
    </ComEscrita>
  );
}
