import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { ApiError } from "../../api/client.js";
import {
  confirmStakeholder,
  listStakeholderCandidates,
  listStakeholders,
  removeStakeholder,
  updateStakeholder,
  type StakeholderCandidateDto,
  type StakeholderDto,
  type UpdateStakeholderPayload,
} from "../../api/stakeholders.js";
import {
  decisionRoleLabel,
  influenceBadge,
  stanceBadge,
  type BadgeVariant,
} from "../people/format.js";

interface SelectOption {
  value: string;
  label: string;
}

const ROLE_OPTIONS: SelectOption[] = [
  { value: "decisor-economico", label: "Decisor econômico" },
  { value: "decisor-tecnico", label: "Decisor técnico" },
  { value: "comprador", label: "Comprador" },
  { value: "usuario", label: "Usuário" },
  { value: "influenciador", label: "Influenciador" },
  { value: "patrocinador", label: "Patrocinador orçamentário" },
  { value: "detrator", label: "Detrator" },
  { value: "juridico", label: "Jurídico" },
  { value: "financeiro", label: "Financeiro" },
  { value: "consultor", label: "Consultor" },
  { value: "desconhecido", label: "Desconhecido" },
];

/**
 * Mesma taxonomia `contact_influence`/`contact_stance` de `people` (D11) — ver a nota de
 * `0079_opportunity_stakeholders.ts`. Esta tela não busca `GET /taxonomy` (não existe cliente
 * frontend para isso ainda em nenhuma tela de Pessoas, achado desta fase): lista os termos
 * SYSTEM padrão, na mesma grafia validada pelo backend. Uma organização que desativou ou
 * renomeou o termo default recebe 400 real do backend ao salvar — não um erro silencioso.
 */
const INFLUENCE_OPTIONS: SelectOption[] = [
  { value: "alta", label: "Alta" },
  { value: "media", label: "Média" },
  { value: "baixa", label: "Baixa" },
];

const INTEREST_OPTIONS: SelectOption[] = [
  { value: "alto", label: "Alto" },
  { value: "medio", label: "Médio" },
  { value: "baixo", label: "Baixo" },
];

const STANCE_OPTIONS: SelectOption[] = [
  { value: "promotor", label: "Promotor" },
  { value: "favoravel", label: "Favorável" },
  { value: "neutro", label: "Neutro" },
  { value: "cetico", label: "Cético" },
  { value: "opositor", label: "Opositor" },
  { value: "desconhecido", label: "Postura desconhecida" },
];

const INTEREST_LABEL: Record<string, string> = { alto: "Alto", medio: "Médio", baixo: "Baixo" };
const INTEREST_VARIANT: Record<string, BadgeVariant> = {
  alto: "success",
  medio: "warning",
  baixo: "inactive",
};

function interestBadge(value: string | null): { label: string; variant: BadgeVariant } | null {
  if (!value) return null;
  return { label: INTEREST_LABEL[value] ?? value, variant: INTEREST_VARIANT[value] ?? "inactive" };
}

interface StakeholderFormState {
  role: string;
  influence: string;
  interest: string;
  stance: string;
  reportsToPersonId: string;
}

function suggestionToForm(candidate: StakeholderCandidateDto): StakeholderFormState {
  return {
    role: candidate.suggestedRole ?? "",
    influence: candidate.suggestedInfluence ?? "",
    interest: "",
    stance: candidate.suggestedStance ?? "",
    reportsToPersonId: "",
  };
}

function stakeholderToForm(stakeholder: StakeholderDto): StakeholderFormState {
  return {
    role: stakeholder.role ?? "",
    influence: stakeholder.influence ?? "",
    interest: stakeholder.interest ?? "",
    stance: stakeholder.stance ?? "",
    reportsToPersonId: stakeholder.reportsToPersonId ?? "",
  };
}

function formToPayload(form: StakeholderFormState): UpdateStakeholderPayload {
  return {
    role: form.role || undefined,
    influence: form.influence || undefined,
    interest: form.interest || undefined,
    stance: form.stance || undefined,
    reportsToPersonId: form.reportsToPersonId || undefined,
  };
}

type ButtonVariant = "primary" | "secondary" | "ghost";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const buttonVariantClasses: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-brand-action text-brand-action-contrast shadow-sm hover:bg-brand-action-hover",
  secondary: "border-border bg-surface text-text hover:bg-neutral-100",
  ghost: "border-transparent bg-transparent text-accent hover:bg-mist",
};

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 type-button transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${buttonVariantClasses[variant]} ${className}`}
      {...props}
    />
  );
}

/** Estado vazio local — mesma anatomia do `EmptyState` do pacote compartilhado, sem o import. */
function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Pilha de linhas de carregamento local — mesma anatomia do `SkeletonStack` do pacote
 * compartilhado, sem o import. */
function SkeletonStack({ widths = ["70%", "45%", "85%"] }: { widths?: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      {children}
    </span>
  );
}

/** Campo local — mesma anatomia do `Field` do pacote compartilhado, sem o import. */
function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-80 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="type-eyebrow text-text-soft">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Diálogo local — mesma anatomia do `Dialog` do pacote compartilhado, sem o import. O
 * `trigger` é opcional: o diálogo de edição de `StakeholderCard` é controlado só por estado. */
function Dialog({
  trigger,
  title,
  description,
  children,
  open,
  onOpenChange,
}: {
  trigger?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
          <RadixDialog.Content className="pointer-events-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[380px] flex-col gap-3.5 overflow-y-auto rounded-xl bg-surface p-5 shadow-2xl outline-none">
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

export interface StakeholdersPanelProps {
  /** Mesmo padrão de `DocumentsPanel`/`ActivityTimeline`: o pai lê de `useParams` sem `strict`. */
  opportunityId: string | undefined;
}

/**
 * Aba "Stakeholders" real (F2 do programa CMCRM, doc 10 §3) — candidatos automáticos (todo
 * contato já vinculado à empresa da oportunidade), confirmação EXPLÍCITA por clique (nenhum
 * vira stakeholder sozinho), sugestão herdada do cadastro de empresa, edição e desconfirmação.
 */
export function StakeholdersPanel({ opportunityId }: StakeholdersPanelProps) {
  // CRM-AUD2: confirmar/editar/desconfirmar stakeholder exige `business.write`.
  const podeEscrever = usePodeEscrever();
  const [stakeholders, setStakeholders] = useState<StakeholderDto[]>([]);
  const [candidates, setCandidates] = useState<StakeholderCandidateDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!opportunityId) return Promise.resolve();
    return Promise.all([listStakeholders(opportunityId), listStakeholderCandidates(opportunityId)])
      .then(([confirmedList, candidateList]) => {
        setStakeholders(confirmedList);
        setCandidates(candidateList);
        setLoadError(null);
      })
      .catch((err) => {
        setLoadError(
          err instanceof ApiError ? err.message : "Não foi possível carregar stakeholders.",
        );
      })
      .finally(() => setLoading(false));
  }, [opportunityId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!opportunityId) return null;
  if (loading) return <SkeletonStack />;
  if (loadError) return <InlineError message={loadError} variant="banner" />;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="font-sans text-xs font-semibold text-text-soft">
          Stakeholders confirmados ({stakeholders.length})
        </h3>
        {stakeholders.length === 0 ? (
          <EmptyState
            title="Nenhum stakeholder confirmado ainda"
            description="Confirme um candidato abaixo para ele aparecer aqui — nenhum contato entra sozinho."
          />
        ) : (
          <div className="flex flex-col gap-2" data-testid="stakeholder-confirmed-list">
            {stakeholders.map((stakeholder) => (
              <StakeholderCard
                key={stakeholder.id}
                stakeholder={stakeholder}
                stakeholders={stakeholders}
                opportunityId={opportunityId}
                onChanged={load}
              />
            ))}
          </div>
        )}
      </section>

      {podeEscrever ? (
        <section className="flex flex-col gap-2">
          <h3 className="font-sans text-xs font-semibold text-text-soft">
            Candidatos ({candidates.length})
          </h3>
          {candidates.length === 0 ? (
            <EmptyState
              title="Nenhum candidato"
              description="Todos os contatos desta empresa já foram confirmados ou desconfirmados — ou a empresa ainda não tem contato cadastrado."
            />
          ) : (
            <div className="flex flex-col gap-2" data-testid="stakeholder-candidate-list">
              {candidates.map((candidate) => (
                <CandidateRow
                  key={candidate.personId}
                  candidate={candidate}
                  opportunityId={opportunityId}
                  onConfirmed={load}
                />
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}

function CandidateRow({
  candidate,
  opportunityId,
  onConfirmed,
}: {
  candidate: StakeholderCandidateDto;
  opportunityId: string;
  onConfirmed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<StakeholderFormState>(() => suggestionToForm(candidate));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setForm(suggestionToForm(candidate));
      setError(null);
    }
  }

  async function onConfirm() {
    setSubmitting(true);
    setError(null);
    try {
      await confirmStakeholder(opportunityId, {
        personId: candidate.personId,
        ...formToPayload(form),
      });
      setOpen(false);
      onConfirmed();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível confirmar o stakeholder.");
    } finally {
      setSubmitting(false);
    }
  }

  const hasSuggestion =
    candidate.suggestedInfluence || candidate.suggestedRole || candidate.suggestedStance;

  return (
    <div
      data-testid="stakeholder-candidate-row"
      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm"
    >
      <div className="flex flex-col gap-1">
        <span className="font-sans text-xs font-semibold text-text">{candidate.personName}</span>
        <span className="font-sans type-aux text-text-muted">
          {candidate.personTitle ?? "—"}
          {candidate.companyDepartment ? ` · ${candidate.companyDepartment}` : ""}
        </span>
        {hasSuggestion ? (
          <span className="font-sans type-aux text-text-muted">
            Sugestão herdada do cadastro da empresa:{" "}
            {candidate.suggestedRole ? decisionRoleLabel(candidate.suggestedRole) : "—"}
            {candidate.suggestedInfluence
              ? ` · ${influenceBadge(candidate.suggestedInfluence, { short: true })?.label ?? candidate.suggestedInfluence}`
              : ""}
            {candidate.suggestedStance
              ? ` · ${stanceBadge(candidate.suggestedStance)?.label ?? candidate.suggestedStance}`
              : ""}
          </span>
        ) : null}
      </div>
      <Dialog
        trigger={
          <Button
            type="button"
            variant="primary"
            className="px-2.5 py-1 type-button-sm"
            data-testid="stakeholder-confirm-trigger"
          >
            Confirmar como stakeholder
          </Button>
        }
        title={`Confirmar ${candidate.personName} como stakeholder`}
        description="Os campos abaixo vêm sugeridos do cadastro da empresa — ajuste para esta oportunidade específica antes de confirmar."
        open={open}
        onOpenChange={handleOpenChange}
      >
        <StakeholderForm form={form} onChange={setForm} />
        {error ? <InlineError message={error} /> : null}
        <Button
          type="button"
          variant="primary"
          className="mt-1 h-8 type-aux"
          disabled={submitting}
          onClick={() => void onConfirm()}
          data-testid="stakeholder-confirm-submit"
        >
          {submitting ? "Confirmando…" : "Confirmar"}
        </Button>
      </Dialog>
    </div>
  );
}

function StakeholderCard({
  stakeholder,
  stakeholders,
  opportunityId,
  onChanged,
}: {
  stakeholder: StakeholderDto;
  stakeholders: StakeholderDto[];
  opportunityId: string;
  onChanged: () => void;
}) {
  const podeEscrever = usePodeEscrever();
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<StakeholderFormState>(() => stakeholderToForm(stakeholder));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleEditOpenChange(next: boolean) {
    setEditOpen(next);
    if (next) {
      setForm(stakeholderToForm(stakeholder));
      setError(null);
    }
  }

  async function onSave() {
    setSubmitting(true);
    setError(null);
    try {
      await updateStakeholder(opportunityId, stakeholder.id, formToPayload(form));
      setEditOpen(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSubmitting(false);
    }
  }

  async function onRemove() {
    setSubmitting(true);
    try {
      await removeStakeholder(opportunityId, stakeholder.id);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível desconfirmar.");
      setSubmitting(false);
    }
  }

  const influence = influenceBadge(stakeholder.influence);
  const stance = stanceBadge(stakeholder.stance);
  const interest = interestBadge(stakeholder.interest);
  const otherStakeholders = stakeholders.filter((s) => s.id !== stakeholder.id);

  return (
    <div
      data-testid="stakeholder-confirmed-card"
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3 py-2.5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="font-sans text-xs font-semibold text-text">
            {stakeholder.personName}
          </span>
          <span className="font-sans type-aux text-text-muted">
            {stakeholder.personTitle ?? "—"}
            {stakeholder.role ? ` · ${decisionRoleLabel(stakeholder.role)}` : ""}
          </span>
          {stakeholder.reportsToPersonName ? (
            <span className="font-sans type-aux text-text-muted">
              Reporta a {stakeholder.reportsToPersonName}
            </span>
          ) : null}
        </div>
        <div className="flex gap-2">
          {podeEscrever ? (
            <>
              <Button
                type="button"
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                onClick={() => handleEditOpenChange(true)}
                data-testid="stakeholder-edit-trigger"
              >
                Editar
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="px-2.5 py-1 type-button-sm"
                disabled={submitting}
                onClick={() => void onRemove()}
                data-testid="stakeholder-remove"
              >
                Desconfirmar
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {influence ? <Badge variant={influence.variant}>{influence.label}</Badge> : null}
        {interest ? <Badge variant={interest.variant}>Interesse {interest.label}</Badge> : null}
        {stance ? <Badge variant={stance.variant}>{stance.label}</Badge> : null}
      </div>
      {error ? <InlineError message={error} className="type-aux" /> : null}

      <Dialog
        title={`Editar ${stakeholder.personName}`}
        description="Estes campos valem só para esta oportunidade."
        open={editOpen}
        onOpenChange={handleEditOpenChange}
      >
        <StakeholderForm
          form={form}
          onChange={setForm}
          reportsToOptions={otherStakeholders.map((s) => ({
            value: s.personId,
            label: s.personName,
          }))}
        />
        <Button
          type="button"
          variant="primary"
          className="mt-1 h-8 type-aux"
          disabled={submitting}
          onClick={() => void onSave()}
          data-testid="stakeholder-edit-submit"
        >
          {submitting ? "Salvando…" : "Salvar"}
        </Button>
      </Dialog>
    </div>
  );
}

function StakeholderForm({
  form,
  onChange,
  reportsToOptions = [],
}: {
  form: StakeholderFormState;
  onChange: (form: StakeholderFormState) => void;
  reportsToOptions?: SelectOption[];
}) {
  return (
    <div className="flex flex-col gap-3">
      <Field label="Papel na decisão" htmlFor="stakeholder-role">
        <select
          id="stakeholder-role"
          value={form.role}
          onChange={(event) => onChange({ ...form, role: event.target.value })}
          className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
        >
          <option value="">Selecione…</option>
          {ROLE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Influência nesta oportunidade" htmlFor="stakeholder-influence">
        <select
          id="stakeholder-influence"
          value={form.influence}
          onChange={(event) => onChange({ ...form, influence: event.target.value })}
          className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
        >
          <option value="">Selecione…</option>
          {INFLUENCE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Interesse neste negócio" htmlFor="stakeholder-interest">
        <select
          id="stakeholder-interest"
          value={form.interest}
          onChange={(event) => onChange({ ...form, interest: event.target.value })}
          className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
        >
          <option value="">Selecione…</option>
          {INTEREST_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Postura nesta oportunidade" htmlFor="stakeholder-stance">
        <select
          id="stakeholder-stance"
          value={form.stance}
          onChange={(event) => onChange({ ...form, stance: event.target.value })}
          className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
        >
          <option value="">Selecione…</option>
          {STANCE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      {reportsToOptions.length > 0 ? (
        <Field label="Reporta a (opcional)" htmlFor="stakeholder-reports-to">
          <select
            id="stakeholder-reports-to"
            value={form.reportsToPersonId}
            onChange={(event) => onChange({ ...form, reportsToPersonId: event.target.value })}
            className="h-[34px] rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
          >
            <option value="">Nenhum</option>
            {reportsToOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
    </div>
  );
}
