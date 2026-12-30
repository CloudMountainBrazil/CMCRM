import { textoDaIA, textoDeFalha } from "../../shared/textoDaIA.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useEffect, useRef, useState } from "react";
import { useParams } from "@tanstack/react-router";
import { Badge, EmptyState, SectionCard, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  getMeeting,
  getMeetingReadaiComparison,
  uploadMeetingRecording,
  type MeetingDto,
  type MeetingReadaiComparisonDto,
} from "../../api/meetings.js";
import { seloDaReuniao, formatMeetingDateLabel } from "./format.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { BotaoArquivo } from "../../shared/BotaoArquivo.js";
import { EditarReuniaoDialog } from "./EditarReuniaoDialog.js";
import { RegistroDaReuniao } from "./RegistroDaReuniao.js";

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
  // CRM-AUD2: enviar gravação (inicia o processamento) exige `business.write`.
  const podeEscrever = usePodeEscrever();
  const custo = useCustoDeIa(podeEscrever ? "gravacao" : null);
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold text-text">{meeting.title}</h2>
          <p className="mt-0.5 font-sans text-xs text-text-soft">
            {/* Data e hora são metadado (doc VOCABULARIO §F) — mono; empresa/oportunidade são dado de leitura. */}
            <span className="font-mono">{formatMeetingDateLabel(meeting.scheduledAt)}</span> ·{" "}
            {meeting.companyName ?? "Interna"}
            {meeting.opportunityName ? ` · ${meeting.opportunityName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={seloDaReuniao(meeting).variant}>{seloDaReuniao(meeting).label}</Badge>
          {!meeting.archivedAt ? (
            <EditarReuniaoDialog meeting={meeting} onSaved={setMeeting} />
          ) : null}
        </div>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <RegistroDaReuniao
          key={meeting.id}
          meetingId={meeting.id}
          podeEditar={podeEscrever && !meeting.archivedAt}
          onSalvo={() => setGeneration((g) => g + 1)}
        />
        <div className="flex min-w-0 flex-col gap-4">
          <SectionCard title="Participantes">
            <p className="font-sans type-aux text-text">
              {meeting.attendeeNames.length > 0
                ? meeting.attendeeNames.join(", ")
                : "Nenhum participante informado."}
            </p>
          </SectionCard>

          {podeEscrever && !meeting.recordingStorageKey ? (
            <SectionCard title="Gravação">
              <AvisoDeCustoDeIa custo={custo}>
                Envie a gravação da reunião para gerar a transcrição e o resumo.
              </AvisoDeCustoDeIa>
              <BotaoArquivo
                inputRef={inputRef}

                /* doc 19 Fase 7: campo sem rótulo nenhum — `label` (critical) no axe. */
                aria-label="Arquivo de gravação da reunião"
                accept="audio/*"
                disabled={uploading || custo.bloqueado}
                onChange={() => void handleFileChange()}
              />
              {uploading ? (
                <p className="mt-1 font-sans type-aux text-text-muted">Enviando a gravação…</p>
              ) : null}
            </SectionCard>
          ) : null}

          {error ? <InlineError message={error} /> : null}

          {meeting.status === "processando" ? (
            <SectionCard>
              <p className="font-sans type-aux text-text-soft">
                Gerando a transcrição e o resumo. Você pode fechar esta página; o processamento
                continua.
              </p>
            </SectionCard>
          ) : null}

          {meeting.status === "falha" ? (
            <InlineError
              message={textoDeFalha(meeting.processingError)}
              variant="banner"
              className="type-aux"
            />
          ) : null}

          {meeting.status === "processada" ? (
            <div className="flex flex-col gap-3">
              <SectionCard title="Resumo da gravação">
                <p className="font-sans type-aux text-text">
                  {textoDaIA(meeting.briefingSummary ?? "")}
                </p>
                {meeting.briefingActionItems && meeting.briefingActionItems.length > 0 ? (
                  <ul className="mt-2 list-disc pl-4 font-sans type-aux text-text">
                    {meeting.briefingActionItems.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </SectionCard>

              {/* Fase 7 do doc 14 — dupla análise: só aparece quando o Read.ai TAMBÉM mandou a dele para a mesma reunião (has_dual_analysis). */}
              {comparison ? (
                <div className="rounded-lg border border-accent bg-mist px-3.5 py-3 shadow-sm">
                  <h4 className="type-eyebrow text-text-muted">Dupla análise — CMCRM × Read.ai</h4>
                  <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1">
                    <SectionCard title="Gerado por IA · CMCRM">
                      <p className="font-sans type-aux text-text">
                        {comparison.cmcrm.summary ?? "Sem resumo do CMCRM."}
                      </p>
                      {comparison.cmcrm.actionItems.length > 0 ? (
                        <ul className="mt-2 list-disc pl-4 font-sans type-aux text-text">
                          {comparison.cmcrm.actionItems.map((item, index) => (
                            <li key={index}>{item}</li>
                          ))}
                        </ul>
                      ) : null}
                    </SectionCard>
                    <SectionCard title="Gerado por IA · Read.ai">
                      <p className="font-sans type-aux text-text">
                        {comparison.readai.summary ?? "Sem resumo do Read.ai."}
                      </p>
                      {comparison.readai.actionItems.length > 0 ? (
                        <ul className="mt-2 list-disc pl-4 font-sans type-aux text-text">
                          {comparison.readai.actionItems.map((item, index) => (
                            <li key={index}>{item}</li>
                          ))}
                        </ul>
                      ) : null}
                      {comparison.readai.topics.length > 0 ? (
                        <p className="mt-2 font-sans type-aux text-text-muted">
                          Tópicos: {comparison.readai.topics.join(", ")}
                        </p>
                      ) : null}
                    </SectionCard>
                  </div>
                  <p className="mt-2 font-sans type-aux text-text-muted">
                    Recebido do Read.ai em{" "}
                    <span className="font-mono">
                      {formatEventTimestamp(comparison.readai.receivedAt)}
                    </span>
                  </p>
                </div>
              ) : null}

              {meeting.transcriptText ? (
                <details className="rounded-lg border border-border bg-surface px-3.5 py-3 shadow-sm">
                  <summary className="cursor-pointer type-eyebrow text-text-muted">
                    Transcrição completa
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap font-sans type-aux text-text">
                    {meeting.transcriptText}
                  </p>
                </details>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
