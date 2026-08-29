import { InlineError } from "../../shared/InlineError.js";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Dialog, EmptyState, Field, Select, SkeletonStack } from "design-system";
import type { BadgeVariant, SelectOption } from "design-system";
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
import { decisionRoleLabel, influenceBadge, stanceBadge } from "../people/format.js";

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
      className="flex items-center justify-between gap-3 rounded-ds border border-border bg-surface px-3 py-2"
    >
      <div className="flex flex-col gap-1">
        <span className="font-sans text-xs font-semibold text-text">{candidate.personName}</span>
        <span className="font-sans text-[11px] text-text-muted">
          {candidate.personTitle ?? "—"}
          {candidate.companyDepartment ? ` · ${candidate.companyDepartment}` : ""}
        </span>
        {hasSuggestion ? (
          <span className="font-sans text-[11px] text-text-muted">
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
            className="h-8 px-2.5 text-xs"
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
          className="mt-1 h-8 text-xs"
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
      className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3 py-2.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="font-sans text-xs font-semibold text-text">
            {stakeholder.personName}
          </span>
          <span className="font-sans text-[11px] text-text-muted">
            {stakeholder.personTitle ?? "—"}
            {stakeholder.role ? ` · ${decisionRoleLabel(stakeholder.role)}` : ""}
          </span>
          {stakeholder.reportsToPersonName ? (
            <span className="font-sans text-[11px] text-text-muted">
              Reporta a {stakeholder.reportsToPersonName}
            </span>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            className="h-7 px-2 text-[11px]"
            onClick={() => handleEditOpenChange(true)}
            data-testid="stakeholder-edit-trigger"
          >
            Editar
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-7 px-2 text-[11px]"
            disabled={submitting}
            onClick={() => void onRemove()}
            data-testid="stakeholder-remove"
          >
            Desconfirmar
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {influence ? <Badge variant={influence.variant}>{influence.label}</Badge> : null}
        {interest ? <Badge variant={interest.variant}>Interesse {interest.label}</Badge> : null}
        {stance ? <Badge variant={stance.variant}>{stance.label}</Badge> : null}
      </div>
      {error ? <InlineError message={error} className="text-[11px]" /> : null}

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
          className="mt-1 h-8 text-xs"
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
        <Select
          id="stakeholder-role"
          value={form.role}
          onValueChange={(value) => onChange({ ...form, role: value })}
          options={ROLE_OPTIONS}
          placeholder="Selecione"
        />
      </Field>
      <Field label="Influência nesta oportunidade" htmlFor="stakeholder-influence">
        <Select
          id="stakeholder-influence"
          value={form.influence}
          onValueChange={(value) => onChange({ ...form, influence: value })}
          options={INFLUENCE_OPTIONS}
          placeholder="Selecione"
        />
      </Field>
      <Field label="Interesse neste negócio" htmlFor="stakeholder-interest">
        <Select
          id="stakeholder-interest"
          value={form.interest}
          onValueChange={(value) => onChange({ ...form, interest: value })}
          options={INTEREST_OPTIONS}
          placeholder="Selecione"
        />
      </Field>
      <Field label="Postura nesta oportunidade" htmlFor="stakeholder-stance">
        <Select
          id="stakeholder-stance"
          value={form.stance}
          onValueChange={(value) => onChange({ ...form, stance: value })}
          options={STANCE_OPTIONS}
          placeholder="Selecione"
        />
      </Field>
      {reportsToOptions.length > 0 ? (
        <Field label="Reporta a (opcional)" htmlFor="stakeholder-reports-to">
          <Select
            id="stakeholder-reports-to"
            value={form.reportsToPersonId}
            onValueChange={(value) => onChange({ ...form, reportsToPersonId: value })}
            options={reportsToOptions}
            placeholder="Nenhum"
          />
        </Field>
      ) : null}
    </div>
  );
}
