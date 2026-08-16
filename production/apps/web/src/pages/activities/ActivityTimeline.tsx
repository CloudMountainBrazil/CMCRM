import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, Input, Select } from "design-system";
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
        <Select
          aria-label="Tipo de atividade"
          value={kind}
          onValueChange={(value) => setKind(value as ActivityKind)}
          options={KIND_OPTIONS}
          className="w-36"
        />
        <Input
          aria-label="Assunto da atividade"
          placeholder="Ex.: Ligação de alinhamento"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          className="flex-1"
        />
        <Button type="button" onClick={handleAdd} disabled={submitting || !subject.trim()}>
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
              className="flex flex-col gap-0.5 rounded-ds border border-border bg-surface px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <Badge variant="inactive">{KIND_LABEL[activity.kind]}</Badge>
                <span className="text-xs font-semibold text-text">{activity.subject}</span>
              </div>
              <span className="font-sans text-[11px] text-text-muted">
                {new Date(activity.occurredAt).toLocaleString("pt-BR", {
                  day: "2-digit",
                  month: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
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
