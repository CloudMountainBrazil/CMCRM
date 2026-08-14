import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  Badge,
  type BadgeVariant,
  Button,
  EmptyState,
  Input,
  SkeletonStack,
  Tabs,
} from "design-system";
import { ACTION_LABEL, summarizeChanges } from "../admin/AdminAuditTrailPage.js";
import { type AuditLogEntryDto, listAuditLog } from "../../api/audit.js";
import { ApiError } from "../../api/client.js";
import {
  type CommunicationDto,
  type CommunicationStatus,
  listCommunications,
} from "../../api/communications.js";
import {
  type MeetingDto,
  getMeeting,
  listMeetings,
  uploadOpportunityVoiceNote,
} from "../../api/meetings.js";
import {
  getOpportunity,
  moveOpportunityStage,
  type OpportunityListItemDto,
  rerouteOpportunity,
} from "../../api/opportunities.js";
import {
  DEAL_TYPE_LABEL,
  listPipelines,
  type PipelineDto,
  type PipelineStageDto,
} from "../../api/pipelines.js";
import { ActivityTimeline } from "../activities/ActivityTimeline.js";
import { DocumentsPanel } from "../documents/DocumentsPanel.js";
import {
  MEETING_STATUS_LABEL,
  MEETING_STATUS_VARIANT,
  formatMeetingDateLabel,
} from "../meetings/format.js";
import { ProposalsPanel } from "../proposals/ProposalsPanel.js";
import {
  OPPORTUNITY_RISK_BADGE_VARIANT,
  OPPORTUNITY_RISK_LABEL,
  dateInputValueToIso,
  formatCloseDate,
  formatCurrencyBRL,
  isoToDateInputValue,
  missingEntryRequirements,
  opportunityRiskLevel,
  opportunityValueNumber,
  outcomeBadge,
} from "./format.js";

const COMMUNICATION_STATUS_LABEL: Record<CommunicationStatus, string> = {
  aguardando_humano: "Aguardando humano",
  em_atendimento: "Em atendimento",
  resolvida: "Resolvida",
};

const COMMUNICATION_STATUS_VARIANT: Record<CommunicationStatus, BadgeVariant> = {
  aguardando_humano: "warning",
  em_atendimento: "success",
  resolvida: "inactive",
};

function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {title}
      </h4>
      {children}
    </div>
  );
}

function ListRow({ name, meta }: { name: string; meta?: string }) {
  return (
    <div className="flex items-center gap-2 py-0.5 font-sans text-xs">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="text-[11px] text-text-muted">{meta}</span> : null}
    </div>
  );
}

function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans text-xs text-text-muted">{children}</p>;
}

/** Empty state real e honesto para abas cujo módulo ainda não existe nesta fase (mesmo padrão de `CompanyDetailPage`). */
function ModuleNotBuiltYet({
  moduleLabel,
  phaseLabel,
}: {
  moduleLabel: string;
  phaseLabel: string;
}) {
  return (
    <EmptyState
      title={`${moduleLabel} ainda não existe`}
      description={`Este módulo entra no Gate F na ${phaseLabel} — nada é fabricado aqui até lá.`}
    />
  );
}

interface PendingAdvance {
  targetStageId: string;
  nextAction: string;
  expectedCloseDate: string;
  outcomeReason: string;
}

/**
 * Oportunidade 360 (Fase 3, doc 10 §3) — evolução real de `OpportunityDetailPage.tsx` do
 * protótipo: dado real via `GET /opportunities/:id` + `GET /pipelines` (para achar a
 * próxima etapa aberta e seus requisitos). "Visão geral"/"Detalhes" (Fase 3),
 * "Atividades" (Fase 4), "Documentos" (Fase 6) e, desde esta fase, "Propostas" (Fase 8,
 * `ProposalsPanel`) têm dado real — Stakeholders/Produtos (vínculo direto, fora de uma
 * proposta)/PreSales seguem dependendo de módulos/decisões que só existem em fases futuras
 * (mesmo raciocínio de `CompanyDetailPage`, doc 10 §2 item 9): mostram um vazio real, nunca
 * dado fabricado.
 *
 * doc 12 Fase 5 (auditoria de fidelidade): "Comunicações" e "Histórico" mostravam
 * `ModuleNotBuiltYet` apontando para fases do Gate F que já tinham fechado havia muito tempo
 * (Fase 5, Fase 11) — mesmo achado já registrado para a Empresa 360 na Fase 4 deste plano.
 * Religadas para `listCommunications({opportunityId})` (endpoint ganhou o filtro nesta fase,
 * mesmo padrão do `companyId` já existente) e `listAuditLog({entityTable:"opportunities"})`
 * (Fase 11 do Gate F, trigger genérico, mesmo componente reaproveitado de
 * `AdminAuditTrailPage`/`CompanyDetailPage`). A aba "Reuniões" nem existia no array de abas
 * (divergência real contra o protótipo, que sempre teve essa aba) — adicionada usando
 * `listMeetings({opportunityId})`, já real desde o Gate F, só nunca consumida aqui.
 */
export function OpportunityDetailPage() {
  const params = useParams({ strict: false }) as { opportunityId?: string };
  const navigate = useNavigate();
  const opportunityId = params.opportunityId;

  const [opportunity, setOpportunity] = useState<OpportunityListItemDto | null>(null);
  const [stages, setStages] = useState<PipelineStageDto[]>([]);
  const [pipelines, setPipelines] = useState<PipelineDto[]>([]);
  const [rerouting, setRerouting] = useState(false);
  const [rerouteError, setRerouteError] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<MeetingDto[]>([]);
  const [communications, setCommunications] = useState<CommunicationDto[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntryDto[]>([]);
  const [auditForbidden, setAuditForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pendingAdvance, setPendingAdvance] = useState<PendingAdvance | null>(null);
  const [advanceError, setAdvanceError] = useState<string | null>(null);

  // Fase 7 do doc 14 — nota de voz vira reunião real (`POST /opportunities/:id/voice-note`,
  // mesmo pipeline de scan/transcrição/briefing/agente Reuniões da gravação de reunião).
  const [voiceNoteRecording, setVoiceNoteRecording] = useState(false);
  const [voiceNoteBusy, setVoiceNoteBusy] = useState(false);
  const [voiceNoteError, setVoiceNoteError] = useState<string | null>(null);
  const [voiceNoteResult, setVoiceNoteResult] = useState<MeetingDto | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voiceNoteFileInputRef = useRef<HTMLInputElement>(null);
  const canRecordAudio =
    typeof window !== "undefined" &&
    "MediaRecorder" in window &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  async function uploadVoiceNoteBlob(blob: Blob, fileName: string) {
    if (!opportunityId) return;
    setVoiceNoteBusy(true);
    setVoiceNoteError(null);
    try {
      const created = await uploadOpportunityVoiceNote(opportunityId, blob, fileName);
      setVoiceNoteResult(created);
      setMeetings((current) => [created, ...current]);
    } catch (err) {
      setVoiceNoteError(
        err instanceof ApiError ? err.message : "Não foi possível enviar a nota de voz.",
      );
    } finally {
      setVoiceNoteBusy(false);
    }
  }

  async function startVoiceRecording() {
    setVoiceNoteError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        void uploadVoiceNoteBlob(blob, `nota-de-voz-${Date.now()}.webm`);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setVoiceNoteRecording(true);
    } catch {
      setVoiceNoteError("Não foi possível acessar o microfone — use o envio de arquivo abaixo.");
    }
  }

  function stopVoiceRecording() {
    mediaRecorderRef.current?.stop();
    setVoiceNoteRecording(false);
  }

  function handleVoiceNoteFileChange() {
    const file = voiceNoteFileInputRef.current?.files?.[0];
    if (!file) return;
    void uploadVoiceNoteBlob(file, file.name);
    if (voiceNoteFileInputRef.current) voiceNoteFileInputRef.current.value = "";
  }

  function applyVoiceNoteUpdate(updated: MeetingDto) {
    setVoiceNoteResult(updated);
    setMeetings((current) =>
      current.map((meeting) => (meeting.id === updated.id ? updated : meeting)),
    );
  }

  async function pollVoiceNote(meetingId: string) {
    const updated = await getMeeting(meetingId).catch(() => null);
    if (updated) applyVoiceNoteUpdate(updated);
  }

  // Mesmo padrão de polling de `MeetingDetailPage`: a nota de voz processa de verdade no
  // Temporal (transcrição + briefing); esta aba reflete o status real sem WebSocket.
  useEffect(() => {
    if (voiceNoteResult?.status !== "processando") return;
    const meetingId = voiceNoteResult.id;
    const interval = window.setInterval(() => void pollVoiceNote(meetingId), 15_000);
    return () => window.clearInterval(interval);
  }, [voiceNoteResult]);

  useEffect(() => {
    if (!opportunityId) return;
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    Promise.all([
      getOpportunity(opportunityId),
      listPipelines(),
      listMeetings({ opportunityId }),
      listCommunications({ opportunityId }),
    ])
      .then(([opportunityData, pipelines, meetingsData, communicationsData]) => {
        if (cancelled) return;
        setOpportunity(opportunityData);
        setPipelines(pipelines);
        setStages(pipelines.flatMap((pipeline) => pipeline.stages));
        setMeetings(meetingsData);
        setCommunications(communicationsData);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setLoading(false);
        }
      });
    // `GET /audit-log` é restrito a `org_admin` (Fase 11 do Gate F, decisão original) —
    // buscado à parte para um 403 real (perfil sem a permissão) não derrubar o resto da
    // página, só a aba "Histórico" (mesmo padrão de `CompanyDetailPage`).
    listAuditLog({ entityTable: "opportunities", entityId: opportunityId })
      .then((page) => {
        if (!cancelled) setAuditEntries(page.items);
      })
      .catch((err) => {
        if (!cancelled && err instanceof ApiError && err.status === 403) setAuditForbidden(true);
      });
    return () => {
      cancelled = true;
    };
  }, [opportunityId]);

  if (loading) {
    return (
      <div className="flex w-full flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !opportunity) {
    return (
      <div className="flex w-full flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Oportunidade não encontrada"
          description="Esta oportunidade não existe ou você não tem acesso a ela."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/opportunities" })}>
              Voltar para Oportunidades
            </Button>
          }
        />
      </div>
    );
  }

  const isClosed = opportunity.status !== "aberta";
  const closedBadge = outcomeBadge(opportunity);
  /**
   * O pipeline que ATENDE o tipo de negócio desta oportunidade, quando não é o pipeline em que
   * ela está. `undefined` nos dois casos em que não há nada a oferecer: já está no funil certo,
   * ou nenhum pipeline declara atender aquele tipo.
   */
  const wrongPipeline = pipelines.find(
    (pipeline) =>
      pipeline.dealType === opportunity.dealType && pipeline.id !== opportunity.pipelineId,
  );

  async function handleReroute() {
    setRerouting(true);
    try {
      const updated = await rerouteOpportunity(opportunity!.id);
      setOpportunity(updated);
    } catch (err) {
      setRerouteError(
        err instanceof ApiError ? err.message : "Não foi possível mover a oportunidade.",
      );
    } finally {
      setRerouting(false);
    }
  }
  const riskLevel = opportunityRiskLevel(opportunity);

  const openStagesOrdered = stages
    .filter((stage) => stage.type === "aberta")
    .sort((a, b) => a.order - b.order);
  const currentOpenIndex = openStagesOrdered.findIndex(
    (candidate) => candidate.id === opportunity.stageId,
  );
  const nextStage =
    currentOpenIndex >= 0 && currentOpenIndex < openStagesOrdered.length - 1
      ? openStagesOrdered[currentOpenIndex + 1]
      : undefined;

  async function attemptAdvance(
    stageId: string,
    extra: { nextAction?: string; expectedCloseDate?: string; outcomeReason?: string },
  ): Promise<boolean> {
    if (!opportunity) return false;
    try {
      const updated = await moveOpportunityStage(opportunity.id, { stageId, ...extra });
      setOpportunity(updated);
      setAdvanceError(null);
      return true;
    } catch (err) {
      setAdvanceError(
        err instanceof ApiError ? err.message : "Não foi possível avançar a oportunidade.",
      );
      return false;
    }
  }

  function handleAdvance() {
    if (!nextStage || !opportunity) return;
    const missing = missingEntryRequirements(opportunity, nextStage);
    if (missing.length > 0) {
      setPendingAdvance({
        targetStageId: nextStage.id,
        nextAction: opportunity.nextAction ?? "",
        expectedCloseDate: isoToDateInputValue(opportunity.expectedCloseDate),
        outcomeReason: "",
      });
      return;
    }
    void attemptAdvance(nextStage.id, {});
  }

  async function submitAdvance() {
    if (!pendingAdvance) return;
    const stage = stages.find((candidate) => candidate.id === pendingAdvance.targetStageId);
    if (!stage) return;
    const payload: { nextAction?: string; expectedCloseDate?: string; outcomeReason?: string } = {};
    if (stage.requiresNextAction) {
      if (!pendingAdvance.nextAction.trim()) return;
      payload.nextAction = pendingAdvance.nextAction.trim();
    }
    if (stage.requiresExpectedCloseDate) {
      const iso = dateInputValueToIso(pendingAdvance.expectedCloseDate);
      if (!iso) return;
      payload.expectedCloseDate = iso;
    }
    if (stage.type === "perdida") {
      if (!pendingAdvance.outcomeReason.trim()) return;
      payload.outcomeReason = pendingAdvance.outcomeReason.trim();
    }
    const success = await attemptAdvance(stage.id, payload);
    if (success) setPendingAdvance(null);
  }

  return (
    <div className="flex w-full flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold text-text">
              {opportunity.name} · {opportunity.companyName}
            </h1>
            {closedBadge ? <Badge variant={closedBadge.variant}>{closedBadge.label}</Badge> : null}
          </div>
          <div className="flex gap-2">
            {/*
              Doc 14 Fase 5 escopo 2: reclassificar o tipo NÃO move a oportunidade (regra da
              migration 0052 — negócio real não troca de funil sozinho). Este botão é a ação
              humana explícita que move, e só aparece quando há de fato outro destino.
            */}
            {!isClosed && wrongPipeline ? (
              <Button variant="secondary" onClick={handleReroute} disabled={rerouting}>
                {rerouting ? "Movendo…" : `Mover para ${wrongPipeline.name}`}
              </Button>
            ) : null}
            {!isClosed && nextStage ? (
              <Button variant="primary" onClick={handleAdvance}>
                Avançar
              </Button>
            ) : null}
          </div>
        </div>
        {rerouteError ? <p className="font-sans text-[12px] text-danger">{rerouteError}</p> : null}
        <span className="font-sans text-xs text-text-soft">
          {[
            opportunity.stageName,
            formatCurrencyBRL(opportunityValueNumber(opportunity)),
            isClosed ? undefined : `Fechamento ${formatCloseDate(opportunity.expectedCloseDate)}`,
            opportunity.ownerName,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      {advanceError ? (
        <div className="flex items-start gap-2.5 rounded-ds border border-danger bg-danger-bg px-3.5 py-2.5 font-sans text-xs text-danger">
          <span aria-hidden="true">⚠</span>
          <span>{advanceError}</span>
        </div>
      ) : null}

      {closedBadge ? (
        <div
          className={`rounded-ds border px-3.5 py-2.5 font-sans text-xs ${opportunity.status === "ganha" ? "border-success bg-success-bg text-success" : "border-danger bg-danger-bg text-danger"}`}
        >
          Oportunidade fechada como {closedBadge.label} —{" "}
          {opportunity.outcomeReason ?? formatCurrencyBRL(opportunityValueNumber(opportunity))}.
        </div>
      ) : null}

      {pendingAdvance ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-ds border border-warning bg-warning-bg px-3.5 py-2.5 font-sans text-xs text-warning">
            <span aria-hidden="true">⚠</span>
            <span>
              Não foi possível avançar para{" "}
              {stages.find((s) => s.id === pendingAdvance.targetStageId)?.name} — faltam dados
              obrigatórios. Corrija abaixo para continuar.
            </span>
          </div>
          <div className="flex max-w-[420px] flex-col gap-3 rounded-ds border border-border bg-surface px-3.5 py-3">
            {(() => {
              const stage = stages.find((s) => s.id === pendingAdvance.targetStageId);
              if (!stage) return null;
              return (
                <>
                  {stage.requiresNextAction ? (
                    <label className="flex flex-col gap-1.5 font-sans text-xs">
                      <span className="font-medium text-text-soft">Próxima ação</span>
                      <Input
                        value={pendingAdvance.nextAction}
                        onChange={(event) =>
                          setPendingAdvance({ ...pendingAdvance, nextAction: event.target.value })
                        }
                        error={pendingAdvance.nextAction.trim().length === 0}
                      />
                    </label>
                  ) : null}
                  {stage.requiresExpectedCloseDate ? (
                    <label className="flex flex-col gap-1.5 font-sans text-xs">
                      <span className="font-medium text-text-soft">Previsão de fechamento</span>
                      <Input
                        type="date"
                        value={pendingAdvance.expectedCloseDate}
                        onChange={(event) =>
                          setPendingAdvance({
                            ...pendingAdvance,
                            expectedCloseDate: event.target.value,
                          })
                        }
                      />
                    </label>
                  ) : null}
                  {stage.type === "perdida" ? (
                    <label className="flex flex-col gap-1.5 font-sans text-xs">
                      <span className="font-medium text-text-soft">Motivo da perda</span>
                      <Input
                        value={pendingAdvance.outcomeReason}
                        onChange={(event) =>
                          setPendingAdvance({
                            ...pendingAdvance,
                            outcomeReason: event.target.value,
                          })
                        }
                        error={pendingAdvance.outcomeReason.trim().length === 0}
                      />
                    </label>
                  ) : null}
                </>
              );
            })()}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPendingAdvance(null)}>
                Cancelar
              </Button>
              <Button variant="primary" onClick={() => void submitAdvance()}>
                Salvar e avançar
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <Tabs
        ariaLabel={`Abas de ${opportunity.name}`}
        items={[
          {
            value: "visao",
            label: "Visão geral",
            content: (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <AccountCard title="Situação atual">
                  {opportunity.latestProposalSummary ? (
                    <p className="font-sans text-xs text-text">
                      {opportunity.latestProposalSummary}
                    </p>
                  ) : (
                    <CardEmpty>
                      Sem resumo de situação registrado para esta oportunidade ainda.
                    </CardEmpty>
                  )}
                </AccountCard>
                <AccountCard title="Detalhes comerciais">
                  <ListRow name="Etapa" meta={opportunity.stageName} />
                  <ListRow name="Tipo de negócio" meta={DEAL_TYPE_LABEL[opportunity.dealType]} />
                  <ListRow
                    name="Valor"
                    meta={formatCurrencyBRL(opportunityValueNumber(opportunity))}
                  />
                  <ListRow name="Origem" meta={opportunity.origin ?? "—"} />
                  {opportunity.presalesUserName ? (
                    <ListRow name="Pré-vendas" meta={opportunity.presalesUserName} />
                  ) : null}
                </AccountCard>
                <AccountCard title={isClosed ? "Encerramento" : "Próxima ação"}>
                  {isClosed ? (
                    <ListRow name={opportunity.outcomeReason ?? "—"} />
                  ) : opportunity.nextAction ? (
                    <ListRow
                      name={opportunity.nextAction}
                      meta={opportunity.ownerName ?? undefined}
                    />
                  ) : (
                    <CardEmpty>Nenhuma próxima ação registrada.</CardEmpty>
                  )}
                </AccountCard>
                <AccountCard title="Riscos">
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                      Nível
                    </span>
                    <Badge variant={OPPORTUNITY_RISK_BADGE_VARIANT[riskLevel]}>
                      {OPPORTUNITY_RISK_LABEL[riskLevel]}
                    </Badge>
                  </div>
                  {opportunity.risks && opportunity.risks.length > 0 ? (
                    opportunity.risks.map((risk, index) => (
                      <div
                        key={index}
                        className="flex items-start gap-1.5 font-sans text-xs text-warning"
                      >
                        <span aria-hidden="true">⚠</span>
                        <span>{risk}</span>
                      </div>
                    ))
                  ) : (
                    <CardEmpty>Nenhum risco registrado no momento.</CardEmpty>
                  )}
                </AccountCard>
              </div>
            ),
          },
          {
            value: "stakeholders",
            label: "Stakeholders",
            content: (
              <ModuleNotBuiltYet
                moduleLabel="Stakeholders"
                phaseLabel="uma fase futura (não atribuída no doc 10 §3 atual)"
              />
            ),
          },
          {
            value: "atividades",
            label: "Atividades",
            content: <ActivityTimeline opportunityId={opportunityId} />,
          },
          {
            value: "comunicacoes",
            label: "Comunicações",
            content:
              communications.length === 0 ? (
                <EmptyState
                  title="Nenhuma conversa vinculada"
                  description="Comunicações associadas a esta oportunidade aparecem aqui."
                />
              ) : (
                <AccountCard title="Conversas vinculadas">
                  {communications.map((communication) => (
                    // `communications` não tem rota própria por id (a fila em `/app/communications`
                    // usa seleção em painel lateral, não navegação) — leva à fila real em vez de um
                    // link morto (mesmo padrão de `CompanyDetailPage`).
                    <button
                      key={communication.id}
                      type="button"
                      className="flex w-full items-center justify-between gap-2 py-1 text-left hover:text-accent"
                      onClick={() => void navigate({ to: "/app/communications" })}
                    >
                      <span className="flex-1 font-sans text-xs font-semibold text-text">
                        {communication.contactName ?? communication.contactPhone} ·{" "}
                        {communication.channel === "whatsapp" ? "WhatsApp" : communication.channel}
                      </span>
                      <Badge variant={COMMUNICATION_STATUS_VARIANT[communication.status]}>
                        {COMMUNICATION_STATUS_LABEL[communication.status]}
                      </Badge>
                    </button>
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "reunioes",
            label: "Reuniões",
            content: (
              <div className="flex flex-col gap-3">
                {/* Fase 7 do doc 14 — nota de voz vira reunião real, mesmo pipeline de gravação. */}
                <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
                  <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    Nota de voz
                  </h4>
                  <div className="flex flex-wrap items-center gap-2">
                    {canRecordAudio ? (
                      <Button
                        variant={voiceNoteRecording ? "danger" : "secondary"}
                        className="h-8 px-3 text-xs"
                        disabled={voiceNoteBusy}
                        onClick={() =>
                          voiceNoteRecording ? stopVoiceRecording() : void startVoiceRecording()
                        }
                      >
                        {voiceNoteRecording
                          ? "Parar gravação"
                          : voiceNoteBusy
                            ? "Enviando…"
                            : "Gravar nota de voz"}
                      </Button>
                    ) : null}
                    <span className="font-sans text-[11px] text-text-muted">
                      {canRecordAudio ? "ou" : "Gravação indisponível neste navegador —"} envie um
                      arquivo de áudio:
                    </span>
                    <input
                      ref={voiceNoteFileInputRef}
                      type="file"
                      accept="audio/*"
                      disabled={voiceNoteBusy || voiceNoteRecording}
                      onChange={handleVoiceNoteFileChange}
                      className="font-sans text-xs text-text"
                    />
                  </div>
                  {voiceNoteRecording ? (
                    <p className="font-sans text-[11px] text-warning">
                      Gravando… clique em "Parar gravação" quando terminar.
                    </p>
                  ) : null}
                  {voiceNoteError ? (
                    <p className="font-sans text-[11px] text-danger">{voiceNoteError}</p>
                  ) : null}
                  {voiceNoteResult ? (
                    <div className="flex items-center gap-2">
                      <span className="font-sans text-[11px] text-text-muted">
                        {voiceNoteResult.title}:
                      </span>
                      <Badge variant={MEETING_STATUS_VARIANT[voiceNoteResult.status]}>
                        {MEETING_STATUS_LABEL[voiceNoteResult.status]}
                      </Badge>
                      {voiceNoteResult.status === "processando" ? (
                        <span className="font-sans text-[11px] text-text-muted">
                          processando de verdade no Temporal — esta aba pode ser fechada.
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {meetings.length === 0 ? (
                  <EmptyState
                    title="Nenhuma reunião vinculada"
                    description="Reuniões associadas a esta oportunidade aparecem aqui."
                  />
                ) : (
                  <AccountCard title="Reuniões">
                    {meetings.map((meeting) => (
                      <button
                        key={meeting.id}
                        type="button"
                        className="flex w-full items-center justify-between gap-2 py-1 text-left hover:text-accent"
                        onClick={() => void navigate({ to: `/app/meetings/${meeting.id}` })}
                      >
                        <span className="flex-1 font-sans text-xs font-semibold text-text">
                          {meeting.title} · {formatMeetingDateLabel(meeting.scheduledAt)}
                        </span>
                        <Badge variant={MEETING_STATUS_VARIANT[meeting.status]}>
                          {MEETING_STATUS_LABEL[meeting.status]}
                        </Badge>
                      </button>
                    ))}
                  </AccountCard>
                )}
              </div>
            ),
          },
          {
            value: "produtos",
            label: "Produtos",
            content: (
              <ModuleNotBuiltYet
                moduleLabel="Produtos vinculados diretamente a esta oportunidade (fora de uma proposta)"
                phaseLabel="uma fase futura (não atribuída no doc 10 §3 atual — o catálogo real existe desde a Fase 8, mas só é consultado via a aba Propostas)"
              />
            ),
          },
          {
            value: "propostas",
            label: "Propostas",
            content: (
              <ProposalsPanel
                opportunityId={opportunityId}
                onSummaryChanged={() => {
                  if (opportunityId) getOpportunity(opportunityId).then(setOpportunity);
                }}
              />
            ),
          },
          {
            value: "documentos",
            label: "Documentos",
            content: <DocumentsPanel opportunityId={opportunityId} />,
          },
          {
            value: "presales",
            label: "PreSales",
            content: (
              <ModuleNotBuiltYet
                moduleLabel="Integração PreSales"
                phaseLabel="uma fase futura (doc 01 §12.2)"
              />
            ),
          },
          {
            value: "historico",
            label: "Histórico",
            content: auditForbidden ? (
              <EmptyState
                title="Restrito ao Administrador da Organização"
                description="A trilha de auditoria geral (doc 10 §3 Fase 11) é visível só para org_admin — mesma regra de /app/admin/audit-trail."
              />
            ) : auditEntries.length === 0 ? (
              <EmptyState
                title="Nenhuma alteração registrada"
                description="O histórico de criação/edição desta oportunidade aparecerá aqui."
              />
            ) : (
              <AccountCard title="Histórico de alterações">
                {auditEntries.map((entry) => {
                  const { summary, title } = summarizeChanges(entry.changes);
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0"
                      title={title}
                    >
                      <div className="flex items-center gap-2 font-sans text-[11px] text-text-muted">
                        <span>{new Date(entry.createdAt).toLocaleString("pt-BR")}</span>
                        <span>·</span>
                        <span>{entry.actorUserName ?? "Sistema"}</span>
                        <span>·</span>
                        <span>{ACTION_LABEL[entry.action] ?? entry.action}</span>
                      </div>
                      <span className="font-sans text-xs text-text">{summary}</span>
                    </div>
                  );
                })}
              </AccountCard>
            ),
          },
        ]}
      />
    </div>
  );
}
