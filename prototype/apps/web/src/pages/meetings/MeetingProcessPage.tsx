import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Button, Checkbox } from "design-system";
import type { MeetingProposedAction } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { useMeetingsData } from "./useMeetingsData";

const ATLAS_MEETING_ID = "meeting-atlas-revisao-proposta";
const PROCESSING_DELAY_MS = 1200;

type Phase = "processamento" | "erro" | "pacote-pronto" | "aprovado-parcial";

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-ds border border-border bg-surface px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-sans text-[13px] font-semibold text-text">{title}</h4>
        {action}
      </div>
      {children}
    </div>
  );
}

function readProcessErrorFlag(): boolean {
  return new URLSearchParams(window.location.search).get("processError") === "1";
}

function clearProcessErrorFlag() {
  const url = new URL(window.location.href);
  url.searchParams.delete("processError");
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Depois da reunião (Fase 10, `/app/meetings/atlas/process`). Os 4 estados
 * restantes do total de 6 do doc 05 §13 vivem aqui: "processamento" e
 * "pacote pronto" acontecem por interação real (`useEffect` com timeout,
 * simulando o processamento por IA — mesma disciplina de `TodayPage`
 * resolvendo "carregando" fora do motor de cenários, doc 08 item 21);
 * "aprovado parcialmente" é consequência real de "aplicar selecionadas"
 * quando a ação do tipo `kind: "etapa"` está selecionada (ela sempre exige
 * aprovação do gestor, nunca aplica direto — item 50); "erro" não tem sinal
 * persistido real (nenhuma reunião do dataset tem transcrição falha) e usa
 * `?processError=1`, mesmo mecanismo local de `?companiesError=1` (item 40).
 */
export function MeetingProcessPage() {
  const data = useMeetingsData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const meeting = data.meetings.find((candidate) => candidate.id === ATLAS_MEETING_ID);

  const [phase, setPhase] = useState<Phase>(() => (readProcessErrorFlag() ? "erro" : "processamento"));
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [followUp, setFollowUp] = useState("");
  const [appliedIds, setAppliedIds] = useState<string[]>([]);
  const [pendingApprovalIds, setPendingApprovalIds] = useState<string[]>([]);

  // Inicialização a partir do dado real assim que ele chega (`meeting` só
  // existe depois do fetch assíncrono) — ajuste de estado durante a
  // renderização, mesmo padrão de reset de `OpportunitiesPage`/
  // `CompaniesPage` ao trocar de cenário, em vez de `setState` num efeito.
  const [initializedMeetingId, setInitializedMeetingId] = useState<string | null>(null);
  if (meeting && initializedMeetingId !== meeting.id) {
    setInitializedMeetingId(meeting.id);
    setChecked(Object.fromEntries((meeting.proposedActions ?? []).map((action) => [action.id, action.defaultChecked ?? false])));
    setFollowUp(meeting.followUpDraft ?? "");
  }

  useEffect(() => {
    if (phase !== "processamento") return;
    const timer = window.setTimeout(() => setPhase("pacote-pronto"), PROCESSING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (data.loading || !meeting) return <div className="px-6 py-8" />;

  const actions = meeting.proposedActions ?? [];

  function retry() {
    clearProcessErrorFlag();
    setPhase("processamento");
  }

  function applySelected() {
    const selected = actions.filter((action) => checked[action.id]);
    const applied = selected.filter((action) => !action.requiresApproval).map((action) => action.id);
    const pendingApproval = selected.filter((action) => action.requiresApproval).map((action) => action.id);
    setAppliedIds(applied);
    setPendingApprovalIds(pendingApproval);
    if (pendingApproval.length > 0) {
      setPhase("aprovado-parcial");
      showToast(`${applied.length} de ${selected.length} ações aplicadas. Uma ação ficou pendente de aprovação do gestor.`);
    } else {
      showToast(`${applied.length} ações aplicadas.`);
    }
  }

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-ds border border-border bg-surface px-4 py-3.5">
        <h1 className="font-sans text-[15px] font-semibold text-text">Processar reunião com Atlas</h1>
        {phase === "pacote-pronto" ? (
          <Button variant="secondary" onClick={() => showToast("Rascunho salvo.")}>
            Salvar rascunho
          </Button>
        ) : phase === "processamento" ? (
          <Button variant="secondary" disabled>
            Salvar rascunho
          </Button>
        ) : null}
      </div>

      {phase === "processamento" ? (
        <>
          <div className="flex items-center gap-2 rounded-ds border border-warning bg-warning-bg px-4 py-3 font-sans text-xs text-warning">
            <span>Processando transcrição e notas — isso pode levar até 2 minutos.</span>
          </div>
          <Card title="Resumo">
            <div className="skeleton-line" style={{ width: "95%" }} />
          </Card>
          <Card title="Ações propostas">
            <div className="skeleton-line" style={{ width: "70%" }} />
          </Card>
        </>
      ) : null}

      {phase === "erro" ? (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-ds border border-danger bg-danger-bg px-4 py-3 font-sans text-xs text-danger">
            <span className="flex-1">Não foi possível transcrever o áudio enviado. Suas notas manuais continuam disponíveis.</span>
            <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={retry}>
              Tentar novamente
            </Button>
          </div>
          <Card title="Notas manuais">
            <p className="font-sans text-xs text-text">
              {meeting.manualNotes ?? "Cliente aprovou escopo técnico, pediu ajuste de cronograma em +15 dias."}
            </p>
          </Card>
        </>
      ) : null}

      {phase === "pacote-pronto" ? (
        <>
          <div className="flex items-center gap-2 rounded-ds border border-success bg-success-bg px-4 py-3 font-sans text-xs text-success">
            <span>Processamento concluído · 2 min atrás</span>
          </div>
          <Card title="Resumo">
            <p className="font-sans text-xs text-text">
              {meeting.summary ?? "Cliente aprovou escopo técnico e pediu ajuste do cronograma em +15 dias."}
            </p>
          </Card>
          <Card title="Ações propostas">
            <div className="flex flex-col gap-2.5">
              {actions.map((action) => (
                <ActionRow key={action.id} action={action} checked={Boolean(checked[action.id])} onToggle={() =>
                  setChecked((current) => ({ ...current, [action.id]: !current[action.id] }))
                } onShowEvidence={() => showToast(action.evidence ? `Evidência: ${action.evidence}` : "Sem evidência associada.")} />
              ))}
            </div>
          </Card>
          <Card title="Follow-up">
            <textarea
              className="w-full resize-none rounded-ds border border-border bg-surface px-3 py-2 font-sans text-xs text-text outline-none focus-visible:border-accent"
              rows={3}
              value={followUp}
              onChange={(event) => setFollowUp(event.target.value)}
              aria-label="Texto de follow-up"
            />
          </Card>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => navigate({ to: "/app/meetings/atlas" })}>
              Cancelar
            </Button>
            <Button variant="secondary" onClick={applySelected}>
              Aplicar selecionadas
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                applySelected();
                showToast("Rascunho de e-mail de follow-up aberto.");
              }}
            >
              Aplicar e abrir e-mail
            </Button>
          </div>
        </>
      ) : null}

      {phase === "aprovado-parcial" ? (
        <>
          <div className="flex items-center gap-2 rounded-ds border border-success bg-success-bg px-4 py-3 font-sans text-xs text-success">
            <span>
              {appliedIds.length} de {appliedIds.length + pendingApprovalIds.length} ações aplicadas. A alteração pendente ficou aguardando
              aprovação do gestor.
            </span>
          </div>
          <Card title="Aplicadas">
            <div className="flex flex-col gap-1.5">
              {actions
                .filter((action) => appliedIds.includes(action.id))
                .map((action) => (
                  <div key={action.id} className="font-sans text-xs text-text">
                    ✓ {action.label}
                  </div>
                ))}
            </div>
          </Card>
          {pendingApprovalIds.length > 0 ? (
            <Card title="Pendente de aprovação">
              <div className="flex flex-col gap-1.5">
                {actions
                  .filter((action) => pendingApprovalIds.includes(action.id))
                  .map((action) => (
                    <div key={action.id} className="flex items-center justify-between font-sans text-xs">
                      <span className="text-text">{action.label}</span>
                      <span className="text-text-muted">Aguardando gestor</span>
                    </div>
                  ))}
              </div>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function ActionRow({
  action,
  checked,
  onToggle,
  onShowEvidence,
}: {
  action: MeetingProposedAction;
  checked: boolean;
  onToggle: () => void;
  onShowEvidence: () => void;
}) {
  return (
    <div className="flex items-center gap-2 font-sans text-xs text-text">
      <Checkbox id={`action-${action.id}`} checked={checked} onChange={onToggle} />
      <label htmlFor={`action-${action.id}`} className="flex-1 cursor-pointer">
        {action.label}
        {action.diffBefore || action.diffAfter ? (
          <>
            {": "}
            {action.diffBefore ? <span className="text-danger line-through">{action.diffBefore}</span> : null}
            {action.diffBefore ? " → " : ""}
            <span className="text-success">{action.diffAfter}</span>
          </>
        ) : null}
        {action.assignee ? <span className="text-text-muted"> · {action.assignee} · {action.due}</span> : null}
        {action.requiresApproval ? <span className="text-warning"> · exige aprovação do gestor</span> : null}
      </label>
      {action.evidence ? (
        <Button
          variant="ghost"
          className="h-6 px-2 text-[11px]"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onShowEvidence();
          }}
        >
          Ver evidência
        </Button>
      ) : null}
    </div>
  );
}
