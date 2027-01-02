import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useState, type ButtonHTMLAttributes } from "react";
import { ApiError } from "../../api/client.js";
import {
  createActivity,
  listActivities,
  updateActivity,
  type ActivityDto,
  type ActivityKind,
} from "../../api/activities.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { useAoCriarRegistro } from "../../shared/registroCriado.js";
import {
  ArchiveConfirmDialog,
  ArchiveFilterToggle,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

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
      className={`inline-flex items-center gap-1.5 rounded-lg bg-brand-action px-3 py-1.5 type-button text-brand-action-contrast shadow-sm transition-colors hover:bg-brand-action-hover disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      {...props}
    />
  );
}

/** Selo local — mesma anatomia do `Badge` do pacote compartilhado, sem o import. Só o tom
 * `inactive` é usado aqui: a etiqueta é o tipo da atividade, não um estado. */
function Badge({ children }: { children: string }) {
  return (
    <span className="inline-flex h-[22px] items-center rounded-full bg-inactive-bg px-2.5 font-sans text-xs font-semibold text-inactive">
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
  const criar = useChaveDeCriacao();
  const [kind, setKind] = useState<ActivityKind>("nota");
  const [subject, setSubject] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — caso puro de "buscar ao montar/quando dependências mudam".
   * `activitiesQuery.refetch()` substitui `setGeneration((g) => g + 1)` em `handleAdd`.
   */
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — default esconde arquivada, como o backend já faz. */
  const [showArchived, setShowArchived] = useState(false);
  const activitiesQuery = useAsyncData<ActivityDto[]>(
    () => listActivities({ companyId, opportunityId, personId, includeArchived: showArchived }),
    [companyId, opportunityId, personId, showArchived],
  );
  useAoCriarRegistro("atividade", activitiesQuery.refetch);
  const activities = activitiesQuery.data ?? [];
  const loading = activitiesQuery.loading;
  const archiveAction = useArchiveAction(updateActivity);
  const isOrgAdmin = useShellData().user?.role === "org_admin";
  // CRM-AUD2: registrar e arquivar atividade exige `business.write` (BusinessWriteGuard).
  const podeEscrever = usePodeEscrever();

  async function handleAdd() {
    if (!subject.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await criar((chave) =>
        createActivity(
          { kind, subject: subject.trim(), companyId, opportunityId, personId },
          chave,
        ),
      );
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
      {podeEscrever ? (
        <div className="formulario flex flex-wrap items-end gap-2">
          <select
            aria-label="Tipo de atividade"
            value={kind}
            onChange={(event) => setKind(event.target.value as ActivityKind)}
            className="h-[34px] !w-36 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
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
            className="h-[34px] !w-auto min-w-48 flex-1 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text outline-none focus:border-accent"
          />
          <Button onClick={handleAdd} disabled={submitting || !subject.trim()}>
            {submitting ? "Registrando…" : "Registrar"}
          </Button>
        </div>
      ) : null}
      <ArchiveFilterToggle
        checked={showArchived}
        onChange={setShowArchived}
        id="mostrar-arquivados-atividades"
      />
      {error ? <InlineError message={error} /> : null}
      {loading ? (
        <p className="font-sans type-aux text-text-muted">Carregando…</p>
      ) : activities.length === 0 ? (
        <p className="font-sans type-aux text-text-muted">Nenhuma atividade registrada ainda.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {activities.map((activity) => (
            <div
              key={activity.id}
              className="flex flex-col gap-0.5 rounded-lg border border-border bg-surface px-3 py-2 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Badge>{KIND_LABEL[activity.kind]}</Badge>
                  <span className="text-xs font-semibold text-text">{activity.subject}</span>
                  <ArchivedBadge archivedAt={activity.archivedAt} />
                </span>
                {/* D-ARQUIVAR (decisão do dono, 09/11/2026) — quem pode editar pode arquivar; desarquivar é só org_admin. */}
                {activity.archivedAt ? (
                  isOrgAdmin ? (
                    <button
                      type="button"
                      onClick={() =>
                        archiveAction.request(activity.id, activity.subject, "unarchive")
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
                    >
                      Desarquivar
                    </button>
                  ) : null
                ) : !podeEscrever ? null : (
                  <button
                    type="button"
                    onClick={() => archiveAction.request(activity.id, activity.subject, "archive")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 type-button-sm text-accent hover:bg-mist"
                  >
                    Arquivar
                  </button>
                )}
              </div>
              <span className="font-sans type-aux text-text-muted">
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
                <p className="mt-1 font-sans type-aux text-text">{activity.notes}</p>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <ArchiveConfirmDialog
        target={archiveAction.target}
        pending={archiveAction.pending}
        error={archiveAction.error}
        conflict={archiveAction.conflict}
        onConfirm={() => void archiveAction.confirm(() => activitiesQuery.refetch())}
        onClose={archiveAction.close}
      />
    </div>
  );
}
