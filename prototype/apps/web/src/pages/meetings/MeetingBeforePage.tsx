import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Badge, Button, Checkbox, Dialog, Field, Input, SkeletonStack } from "design-system";
import { useToast } from "../../shell/ToastContext";
import { formatMeetingTime } from "../today/format";
import { meetingProcessRoute } from "./format";
import { useMeetingsData } from "./useMeetingsData";

const ATLAS_MEETING_ID = "meeting-atlas-revisao-proposta";

function Card({ title, aiMark, action, children }: { title: string; aiMark?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-ds border border-border bg-surface px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-sans text-[13px] font-semibold text-text">
          {aiMark ? <span className="mr-1 font-bold text-accent">◆</span> : null}
          {title}
        </h4>
        {action}
      </div>
      {children}
    </div>
  );
}

function readBriefingPendingFlag(): boolean {
  return new URLSearchParams(window.location.search).get("briefingPending") === "1";
}

/**
 * Antes da reunião (Fase 10, `/app/meetings/atlas` — único destino nomeado
 * pelo doc 05 §5). Estado "pendente" (doc 05 §13) não tem sinal real
 * persistido nesta reunião específica (o dado real da reunião da Atlas
 * sempre tem `briefingReady: true` — quem tem briefing pendente de verdade
 * é a reunião de forecast interno, sem rota própria) — reproduzido via
 * `?briefingPending=1`, mesmo mecanismo local de `?companiesImporting=1`/
 * `?companiesError=1` (item 40 do doc 08), documentado como item 50.
 */
export function MeetingBeforePage() {
  const data = useMeetingsData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const meeting = data.meetings.find((candidate) => candidate.id === ATLAS_MEETING_ID);
  const opportunityName = data.opportunities.find((opportunity) => opportunity.id === meeting?.opportunityId)?.name;

  const [objective, setObjective] = useState(meeting?.objective ?? "");
  const [checkedPending, setCheckedPending] = useState<Record<number, boolean>>({});
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");

  if (data.loading || !meeting) return <div className="px-6 py-8" />;

  const pending = readBriefingPendingFlag();
  const evidenceText = meeting.proposedActions?.find((action) => action.id === "meeting-atlas-action-fechamento")?.evidence;

  function toggleFollowUp(index: number) {
    setCheckedPending((current) => ({ ...current, [index]: !current[index] }));
  }

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div>
          <h1 className="font-sans text-[15px] font-semibold text-text">Reunião com Atlas · {formatMeetingTime(meeting.scheduledAt)}</h1>
          <div className="font-sans text-xs text-text-muted">
            {meeting.attendeeNames.length} participantes · {opportunityName ?? "—"}
          </div>
        </div>
        <Button variant={pending ? "secondary" : "primary"} disabled={pending} onClick={() => showToast("Abrir no Meet (simulado).")}>
          Abrir no Meet
        </Button>
      </div>

      {pending ? (
        <>
          <div className="flex items-center gap-2 rounded-ds border border-warning bg-warning-bg px-4 py-3 font-sans text-xs text-warning">
            <span>O briefing ainda está sendo preparado. Isso leva menos de um minuto.</span>
          </div>
          <Card title="Briefing">
            <SkeletonStack />
          </Card>
        </>
      ) : (
        <>
          <Card title="Objetivo">
            <textarea
              className="w-full resize-none rounded-ds border border-border bg-surface px-3 py-2 font-sans text-xs text-text outline-none focus-visible:border-accent"
              rows={2}
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
              aria-label="Objetivo da reunião"
            />
          </Card>

          <Card
            title="Briefing"
            aiMark
            action={
              <Button
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => showToast(evidenceText ? `Evidência: ${evidenceText}` : "Sem evidência associada.")}
              >
                Evidências
              </Button>
            }
          >
            <p className="font-sans text-xs text-text">{meeting.briefingSummary}</p>
          </Card>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <Card title="Participantes">
              <div className="flex flex-col gap-2">
                {(meeting.briefingParticipants ?? []).map((participant) => (
                  <div key={participant.name} className="flex items-center justify-between font-sans text-xs">
                    <span className="font-medium text-text">{participant.name}</span>
                    <span className="text-text-muted">
                      {participant.role} · {participant.relationship}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Pendências">
              <div className="flex flex-col gap-2">
                {(meeting.pendingItems ?? []).map((item, index) => (
                  <div key={item} className="flex items-center gap-2 font-sans text-xs text-text">
                    <Checkbox
                      id={`pendencia-${index}`}
                      checked={Boolean(checkedPending[index])}
                      onChange={() => toggleFollowUp(index)}
                    />
                    <label htmlFor={`pendencia-${index}`} className="cursor-pointer">{item}</label>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card title="Perguntas sugeridas">
            <div className="flex flex-col gap-2">
              {(meeting.suggestedQuestions ?? []).map((question, index) => (
                <div key={question} className="flex items-center gap-2 font-sans text-xs text-text">
                  <Badge variant="inactive">{index + 1}</Badge>
                  <span>{question}</span>
                </div>
              ))}
            </div>
          </Card>

          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setNoteOpen(true)}>
              Adicionar nota
            </Button>
            <Button variant="secondary" onClick={() => showToast("Link do briefing copiado.")}>
              Compartilhar briefing
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const route = meetingProcessRoute(meeting.id);
                if (route) navigate({ to: route });
              }}
            >
              Processar reunião
            </Button>
          </div>
        </>
      )}

      <Dialog trigger={<span />} open={noteOpen} onOpenChange={setNoteOpen} title="Adicionar nota" description={meeting.title}>
        <Field label="Nota" htmlFor="meeting-note">
          <Input id="meeting-note" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Escreva uma nota rápida" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setNoteOpen(false)}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setNoteOpen(false);
              setNoteDraft("");
              showToast("Nota adicionada.");
            }}
          >
            Salvar
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
