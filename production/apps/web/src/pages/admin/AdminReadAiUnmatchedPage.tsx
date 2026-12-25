import { ConfirmarDialog } from "../../shared/ConfirmarDialog.js";
import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Button, EmptyState, Input, SkeletonStack } from "./ui.js";
import { listCompanies, type CompanyListItemDto } from "../../api/companies.js";
import { listOpportunities, type OpportunityListItemDto } from "../../api/opportunities.js";
import {
  discardReadAiMeeting,
  listUnmatchedReadAiMeetings,
  matchReadAiMeeting,
  type ReadAiUnmatchedMeetingDto,
} from "../../api/readai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatEventTimestamp } from "../../shared/datetime.js";

/** Estado de resolução em andamento para UMA reunião (busca de empresa/oportunidade) — só uma por vez, mantido fora do array principal para não re-renderizar tudo a cada tecla. */
interface ResolvingState {
  meetingId: string;
  companyQuery: string;
  companyResults: CompanyListItemDto[];
  selectedCompanyId: string | null;
  opportunities: OpportunityListItemDto[];
  selectedOpportunityId: string;
  searching: boolean;
  saving: boolean;
  error: string | null;
}

/**
 * `/app/admin/integrations/read-ai/unmatched` (Fase 7 do doc 14) — fila real de reuniões do
 * Read.ai que o matching automático (webhook → agente Reuniões) não conseguiu casar sozinho
 * (domínio ambíguo, empresa sem oportunidade única aberta etc). Associar aqui reaproveita a
 * MESMA regra do match automático (`ReadAiService.match`); descartar marca como "não pertence
 * ao CRM" (ex. 1:1 interna), sem apagar o dado recebido do webhook.
 */
export function AdminReadAiUnmatchedPage() {
  const [meetings, setMeetings] = useState<ReadAiUnmatchedMeetingDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resolving, setResolving] = useState<ResolvingState | null>(null);
  const [discardingId, setDiscardingId] = useState<string | null>(null);
  const [descartar, setDescartar] = useState<string | null>(null);

  async function load() {
    try {
      const data = await listUnmatchedReadAiMeetings();
      setMeetings(data);
    } catch (err) {
      setError(mensagemDeCarregamento(err, "a fila do Read.ai"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function startResolving(meetingId: string) {
    setResolving({
      meetingId,
      companyQuery: "",
      companyResults: [],
      selectedCompanyId: null,
      opportunities: [],
      selectedOpportunityId: "",
      searching: false,
      saving: false,
      error: null,
    });
  }

  async function searchCompanies() {
    if (!resolving) return;
    setResolving({ ...resolving, searching: true, error: null });
    try {
      const results = await listCompanies(resolving.companyQuery);
      setResolving((current) => (current ? { ...current, companyResults: results } : current));
    } catch (err) {
      setResolving((current) =>
        current
          ? {
              ...current,
              error: mensagemDeCarregamento(err, "as empresas"),
            }
          : current,
      );
    } finally {
      setResolving((current) => (current ? { ...current, searching: false } : current));
    }
  }

  async function selectCompany(company: CompanyListItemDto) {
    if (!resolving) return;
    setResolving({ ...resolving, selectedCompanyId: company.id, opportunities: [] });
    try {
      const opportunities = await listOpportunities(undefined, company.id);
      setResolving((current) => (current ? { ...current, opportunities } : current));
    } catch {
      // sem oportunidade aberta única cadastrada: o back-end recusa no match, com mensagem real.
    }
  }

  async function confirmMatch() {
    if (!resolving || !resolving.selectedCompanyId) return;
    setResolving({ ...resolving, saving: true, error: null });
    try {
      await matchReadAiMeeting(resolving.meetingId, {
        companyId: resolving.selectedCompanyId,
        opportunityId: resolving.selectedOpportunityId || undefined,
      });
      setResolving(null);
      await load();
    } catch (err) {
      setResolving((current) =>
        current
          ? {
              ...current,
              saving: false,
              error: err instanceof ApiError ? err.message : "Não foi possível associar.",
            }
          : current,
      );
    }
  }

  async function handleDiscard(meetingId: string) {
    setDiscardingId(meetingId);
    try {
      await discardReadAiMeeting(meetingId);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível descartar.");
    } finally {
      setDiscardingId(null);
    }
  }

  if (loading) {
    return (
      <AdminLayout active="readai-fila" title="Read.ai — reuniões sem associação">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="readai-fila"
      title="Read.ai — reuniões sem associação"
      description="Reuniões recebidas do Read.ai que o sistema não conseguiu ligar sozinho a uma empresa ou oportunidade. Ligue à mão ou descarte (por exemplo, uma conversa interna)."
    >
      {error ? <InlineError message={error} /> : null}

      {meetings.length === 0 && podeAfirmarVazio(error) ? (
        <EmptyState
          title="Nenhuma reunião pendente"
          description="Todo evento recente do Read.ai já foi casado automaticamente ou resolvido."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {meetings.map((meeting) => (
            <div
              key={meeting.id}
              className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="type-card-title text-text">
                    {meeting.summary?.slice(0, 140) || "Sem resumo — ver participantes/tópicos"}
                  </span>
                  <span className="type-aux text-text-muted">
                    Recebida em {formatEventTimestamp(meeting.receivedAt)}
                    {meeting.participants.length > 0 ? ` · ${meeting.participants.join(", ")}` : ""}
                  </span>
                  {meeting.topics.length > 0 ? (
                    <span className="type-aux text-text-muted">
                      Tópicos: {meeting.topics.join(", ")}
                    </span>
                  ) : null}
                </div>
                <div className="flex gap-1.5">
                  <Button
                    variant="secondary"
                    className="px-2.5 py-1 type-button-sm"
                    onClick={() => startResolving(meeting.id)}
                  >
                    Associar
                  </Button>
                  <Button
                    variant="secondary"
                    className="px-2.5 py-1 type-button-sm"
                    disabled={discardingId === meeting.id}
                    onClick={() => setDescartar(meeting.id)}
                  >
                    {discardingId === meeting.id ? "Descartando…" : "Descartar"}
                  </Button>
                </div>
              </div>

              {resolving?.meetingId === meeting.id ? (
                <div className="flex flex-col gap-2 rounded-lg border border-accent bg-mist px-3 py-3">
                  <div className="flex gap-2">
                    <Input
                      id={`readai-company-search-${meeting.id}`}
                      value={resolving.companyQuery}
                      onChange={(event) =>
                        setResolving({ ...resolving, companyQuery: event.target.value })
                      }
                      placeholder="Buscar empresa por nome/CNPJ"
                      className="flex-1"
                    />
                    <Button
                      variant="secondary"
                      className="px-3 py-1.5 type-button"
                      disabled={resolving.searching}
                      onClick={() => void searchCompanies()}
                    >
                      Buscar
                    </Button>
                  </div>
                  {resolving.companyResults.length > 0 ? (
                    <ul className="flex flex-col gap-1">
                      {resolving.companyResults.map((company) => (
                        <li key={company.id}>
                          <button
                            type="button"
                            onClick={() => void selectCompany(company)}
                            className={`w-full rounded-lg border px-2 py-1.5 text-left type-aux ${
                              resolving.selectedCompanyId === company.id
                                ? "border-accent bg-accent/10 text-text"
                                : "border-border bg-surface text-text hover:bg-mist"
                            }`}
                          >
                            {company.name}
                            {company.domain ? ` · ${company.domain}` : ""}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {resolving.selectedCompanyId ? (
                    <select
                      id={`readai-opportunity-select-${meeting.id}`}
                      value={resolving.selectedOpportunityId}
                      onChange={(event) =>
                        setResolving({ ...resolving, selectedOpportunityId: event.target.value })
                      }
                      className="h-9 rounded-lg border border-border bg-surface px-2 font-sans text-xs text-text"
                    >
                      <option value="">
                        Oportunidade aberta automática (recusa se houver mais de uma)
                      </option>
                      {resolving.opportunities.map((opportunity) => (
                        <option key={opportunity.id} value={opportunity.id}>
                          {opportunity.name} ({opportunity.stageName})
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {resolving.error ? (
                    <InlineError message={resolving.error} className="type-aux" />
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      variant="primary"
                      className="px-2.5 py-1 type-button-sm"
                      disabled={!resolving.selectedCompanyId || resolving.saving}
                      onClick={() => void confirmMatch()}
                    >
                      {resolving.saving ? "Associando…" : "Confirmar associação"}
                    </Button>
                    <Button
                      variant="secondary"
                      className="px-2.5 py-1 type-button-sm"
                      onClick={() => setResolving(null)}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
      {descartar ? (
        <ConfirmarDialog
          titulo="Descartar esta reunião"
          texto="Ela sai da fila e não é ligada a nenhuma empresa. Não há como trazer de volta pela tela."
          rotulo="Descartar"
          onConfirmar={() => handleDiscard(descartar)}
          onFechar={() => setDescartar(null)}
        />
      ) : null}
    </AdminLayout>
  );
}
