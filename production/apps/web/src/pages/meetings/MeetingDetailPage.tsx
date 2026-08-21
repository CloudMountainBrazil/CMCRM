import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useRef, useState } from "react";
import { useParams } from "@tanstack/react-router";
import { Badge, EmptyState, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  getMeeting,
  getMeetingReadaiComparison,
  uploadMeetingRecording,
  type MeetingDto,
  type MeetingReadaiComparisonDto,
} from "../../api/meetings.js";
import { MEETING_STATUS_LABEL, MEETING_STATUS_VARIANT, formatMeetingDateLabel } from "./format.js";
import { formatEventTimestamp } from "../../shared/datetime.js";

const POLL_INTERVAL_MS = 15_000;

/**
 * Reunião real (Fase 6, doc 10 §3) — upload de gravação real dispara `meetingProcessingWorkflow`
 * (transcrição real via OpenAI whisper-1 + briefing real via LLM, ambos via Temporal, ADR
 * 0010). Polling real (15s) enquanto `status === "processando"` — prova visível do critério
 * backend-first: esta página pode ser fechada e reaberta (ou o processo que iniciou o upload
 * pode morrer) que o resultado aparece aqui assim que o worker terminar, sem WebSocket.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc27 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function MeetingDetailPage() {
  const params = useParams({ strict: false }) as { meetingId?: string };
  const meetingId = params.meetingId;
  const [meeting, setMeeting] = useState<MeetingDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [comparison, setComparison] = useState<MeetingReadaiComparisonDto | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!meetingId) return;
    let cancelled = false;
    getMeeting(meetingId).then((data) => {
      if (!cancelled) {
        setMeeting(data);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [meetingId, generation]);

  useEffect(() => {
    if (meeting?.status !== "processando") return;
    const interval = setInterval(() => setGeneration((g) => g + 1), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [meeting?.status]);

  // Fase 7 do doc 14 — dupla análise: 404 é o caso comum (a maioria das reuniões não veio do
  // Read.ai) e NÃO é erro — só significa "sem comparação para mostrar", nunca vira `error`.
  useEffect(() => {
    if (!meetingId || meeting?.status !== "processada") return;
    let cancelled = false;
    getMeetingReadaiComparison(meetingId)
      .then((data) => !cancelled && setComparison(data))
      .catch(() => !cancelled && setComparison(null));
    return () => {
      cancelled = true;
    };
  }, [meetingId, meeting?.status]);

  async function handleFileChange() {
    const file = inputRef.current?.files?.[0];
    if (!file || !meetingId) return;
    setUploading(true);
    setError(null);
    try {
      const updated = await uploadMeetingRecording(meetingId, file);
      setMeeting(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível enviar a gravação.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  if (loading) {
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        <SkeletonStack widths={["30%", "60%", "80%"]} />
      </div>
    );
  }

  if (!meeting) {
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        <EmptyState
          title="Reunião não encontrada"
          description="Verifique se o link está correto."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-text">{meeting.title}</h1>
          <p className="mt-0.5 font-sans text-[13px] text-text-soft">
            {formatMeetingDateLabel(meeting.scheduledAt)} · {meeting.companyName ?? "Interna"}
            {meeting.opportunityName ? ` · ${meeting.opportunityName}` : ""}
          </p>
        </div>
        <Badge variant={MEETING_STATUS_VARIANT[meeting.status]}>
          {MEETING_STATUS_LABEL[meeting.status]}
        </Badge>
      </div>

      <div className="rounded-ds border border-border bg-surface px-3.5 py-3">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Participantes
        </h4>
        <p className="mt-1 font-sans text-xs text-text">
          {meeting.attendeeNames.length > 0
            ? meeting.attendeeNames.join(", ")
            : "Nenhum participante informado."}
        </p>
      </div>

      {!meeting.recordingStorageKey ? (
        <div className="rounded-ds border border-border bg-surface px-3.5 py-3">
          <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Gravação
          </h4>
          <p className="mt-1 font-sans text-xs text-text-soft">
            Envie a gravação real da reunião para iniciar a transcrição (OpenAI whisper-1 — Deepgram
            Nova-3, provider default com diarização, segue sem credencial) e o briefing reais via
            Temporal.
          </p>
          <input
            ref={inputRef}
            type="file"
            /* doc 19 Fase 7: campo sem rótulo nenhum — `label` (critical) no axe. */
            aria-label="Arquivo de gravação da reunião"
            accept="audio/*"
            disabled={uploading}
            onChange={() => void handleFileChange()}
            className="mt-2 font-sans text-xs text-text"
          />
          {uploading ? (
            <p className="mt-1 font-sans text-xs text-text-muted">
              Enviando e iniciando o processamento real…
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? <InlineError message={error} /> : null}

      {meeting.status === "processando" ? (
        <div className="rounded-ds border border-border bg-surface px-3.5 py-3">
          <p className="font-sans text-xs text-text-soft">
            Processando de verdade no Temporal (transcrição + briefing) — esta página pode ser
            fechada, o worker continua.
          </p>
        </div>
      ) : null}

      {meeting.status === "falha" ? (
        <InlineError
          message={meeting.processingError ?? "Falha no processamento."}
          variant="banner"
          className="text-xs"
        />
      ) : null}

      {meeting.status === "processada" ? (
        <div className="flex flex-col gap-3">
          <div className="rounded-ds border border-border bg-surface px-3.5 py-3">
            <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Briefing real
            </h4>
            <p className="mt-1 font-sans text-xs text-text">{meeting.briefingSummary}</p>
            {meeting.briefingActionItems && meeting.briefingActionItems.length > 0 ? (
              <ul className="mt-2 list-disc pl-4 font-sans text-xs text-text">
                {meeting.briefingActionItems.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            ) : null}
            <p className="mt-2 font-sans text-[11px] text-text-muted">
              Transcrição real via {meeting.transcriptProvider ?? "provider desconhecido"} (não é o
              provider default Deepgram Nova-3, sem diarização).
            </p>
          </div>

          {/* Fase 7 do doc 14 — dupla análise: só aparece quando o Read.ai TAMBÉM mandou a dele para a mesma reunião (has_dual_analysis). */}
          {comparison ? (
            <div className="rounded-ds border border-accent bg-mist px-3.5 py-3">
              <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Dupla análise — CMCRM × Read.ai
              </h4>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-ds border border-border bg-surface px-3 py-2.5">
                  <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                    Gerado por IA · CMCRM
                  </span>
                  <p className="mt-1 font-sans text-xs text-text">
                    {comparison.cmcrm.summary ?? "Sem resumo do CMCRM."}
                  </p>
                  {comparison.cmcrm.actionItems.length > 0 ? (
                    <ul className="mt-2 list-disc pl-4 font-sans text-xs text-text">
                      {comparison.cmcrm.actionItems.map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <div className="rounded-ds border border-border bg-surface px-3 py-2.5">
                  <span className="font-sans text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                    Gerado por IA · Read.ai
                  </span>
                  <p className="mt-1 font-sans text-xs text-text">
                    {comparison.readai.summary ?? "Sem resumo do Read.ai."}
                  </p>
                  {comparison.readai.actionItems.length > 0 ? (
                    <ul className="mt-2 list-disc pl-4 font-sans text-xs text-text">
                      {comparison.readai.actionItems.map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                  {comparison.readai.topics.length > 0 ? (
                    <p className="mt-2 font-sans text-[11px] text-text-muted">
                      Tópicos: {comparison.readai.topics.join(", ")}
                    </p>
                  ) : null}
                </div>
              </div>
              <p className="mt-2 font-sans text-[11px] text-text-muted">
                Recebido do Read.ai em {formatEventTimestamp(comparison.readai.receivedAt)}
              </p>
            </div>
          ) : null}

          {meeting.transcriptText ? (
            <details className="rounded-ds border border-border bg-surface px-3.5 py-3">
              <summary className="cursor-pointer font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                Transcrição completa
              </summary>
              <p className="mt-2 whitespace-pre-wrap font-sans text-xs text-text">
                {meeting.transcriptText}
              </p>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
