import { InlineError } from "../../shared/InlineError.js";
import { useState, type ButtonHTMLAttributes } from "react";
import { ApiError } from "../../api/client.js";
import {
  createActivity,
  listActivities,
  type ActivityDto,
  type ActivityKind,
} from "../../api/activities.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

const KIND_LABEL: Record<ActivityKind, string> = {
  ligacao: "Ligação",
  email: "E-mail",
  reuniao: "Reunião",
  nota: "Nota",
};
const KIND_OPTIONS = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }));

export interface ActivityTimelineProps {
  companyId?: string;
  opportunityId?: string;
  personId?: string;
}

/** Botão local — mesma anatomia do `Button` do pacote compartilhado, sem o import. */
function Button({
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={`inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-action px-3.5 text-sm font-semibold text-brand-action-contrast shadow-sm transition-colors hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      {...props}
    />
  );
}

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. Só o tom
 * `inactive` é usado aqui: a etiqueta é o tipo da atividade, não um estado. */
function Badge({ children }: { children: string }) {
  return (
    <span className="inline-flex h-[22px] items-center rounded-full bg-inactive-bg px-2.5 font-sans text-[11px] font-semibold text-inactive">
      {children}
    </span>
  );
}

/**
 * Timeline real de atividades (Fase 4, doc 10 §3) — reaproveitada pela aba "Atividades" da
 * Oportunidade 360 e da Empresa 360. Log manual (não deriva de communications/meetings,
 * ainda não reais, doc 10 §6 desta fase) — `ActivitiesService` valida o vínculo chamando o
 * serviço dono (`OpportunitiesService`/`CompaniesService`), nunca lendo a tabela direto.
 */
export function ActivityTimeline({ companyId, opportunityId, personId }: ActivityTimelineProps) {
  const [kind, setKind] = useState<ActivityKind>("nota");
  const [subject, setSubject] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar/quando dependências mudam".
   * `activitiesQuery.refetch()` substitui `setGeneration((g) => g + 1)` em `handleAdd`.
   */
  const activitiesQuery = useAsyncData<ActivityDto[]>(
    () => listActivities({ companyId, opportunityId, personId }),
    [companyId, opportunityId, personId],
  );
  const activities = activitiesQuery.data ?? [];
  const loading = activitiesQuery.loading;

  async function handleAdd() {
    if (!subject.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await createActivity({ kind, subject: subject.trim(), companyId, opportunityId, personId });
      setSubject("");
      activitiesQuery.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível registrar a atividade.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <select
          aria-label="Tipo de atividade"
          value={kind}
          onChange={(event) => setKind(event.target.value as ActivityKind)}
          className="h-[38px] w-36 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text focus:border-accent"
        >
          {KIND_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <input
          aria-label="Assunto da atividade"
          placeholder="Ex.: Ligação de alinhamento"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          className="h-[38px] flex-1 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-sm text-text outline-none focus:border-accent"
        />
        <Button onClick={handleAdd} disabled={submitting || !subject.trim()}>
          {submitting ? "Registrando…" : "Registrar"}
        </Button>
      </div>
      {error ? <InlineError message={error} /> : null}
      {loading ? (
        <p className="font-sans text-xs text-text-muted">Carregando…</p>
      ) : activities.length === 0 ? (
        <p className="font-sans text-xs text-text-muted">Nenhuma atividade registrada ainda.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {activities.map((activity) => (
            <div
              key={activity.id}
              className="flex flex-col gap-0.5 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm"
            >
              <div className="flex items-center gap-2">
                <Badge>{KIND_LABEL[activity.kind]}</Badge>
                <span className="text-xs font-semibold text-text">{activity.subject}</span>
              </div>
              <span className="font-sans text-[11px] text-text-muted">
                <span className="font-mono">
                  {new Date(activity.occurredAt).toLocaleString("pt-BR", {
                    day: "2-digit",
                    month: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                {activity.createdByUserName ? ` · ${activity.createdByUserName}` : ""}
              </span>
              {activity.notes ? (
                <p className="mt-1 font-sans text-xs text-text">{activity.notes}</p>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
