import { useState } from "react";
import { Button, SidePanel } from "design-system";
import type { Recommendation } from "mock-data";

export interface RecommendationDetailPanelProps {
  recommendation: Recommendation | null;
  recordLabel: string;
  onOpenChange: (open: boolean) => void;
  onExecute: () => void;
  onDismiss: () => void;
  onSaveNote: (note: string) => void;
}

const priorityLabel: Record<Recommendation["priority"], string> = { alta: "Alta", media: "Média", baixa: "Baixa" };

/**
 * Painel de detalhe da recomendação (doc 05 §9.2: "abrir recomendação" abre
 * este painel; "ver evidência" e "editar" são ações dentro dele, distintas
 * de "executar ação"/"adiar"/"ignorar" nos botões de rodapé).
 */
export function RecommendationDetailPanel({
  recommendation,
  recordLabel,
  onOpenChange,
  onExecute,
  onDismiss,
  onSaveNote,
}: RecommendationDetailPanelProps) {
  const [showEvidence, setShowEvidence] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftNote, setDraftNote] = useState("");

  // Mesmo padrão de "ajustar estado durante a renderização" de `TodayPage`
  // (reset ao trocar de recomendação, sem `useEffect` + `setState` síncrono).
  const [openRecommendationId, setOpenRecommendationId] = useState(recommendation?.id ?? null);
  if (openRecommendationId !== (recommendation?.id ?? null)) {
    setOpenRecommendationId(recommendation?.id ?? null);
    setShowEvidence(false);
    setEditing(false);
    setDraftNote(recommendation?.reason ?? "");
  }

  const dismissLabel = recommendation?.dismissKind === "adiar" ? "Adiar" : "Ignorar";

  return (
    <SidePanel.Overlay
      open={recommendation !== null}
      onOpenChange={onOpenChange}
      title={recommendation?.title ?? ""}
      subtitle={recordLabel}
    >
      {recommendation ? (
        <>
          <SidePanel.Section>
            <SidePanel.KeyValue label="Prioridade" value={priorityLabel[recommendation.priority]} />
            <SidePanel.KeyValue label="Motivo" value={recommendation.reason} />
          </SidePanel.Section>

          <SidePanel.Section>
            <button
              type="button"
              aria-expanded={showEvidence}
              onClick={() => setShowEvidence((current) => !current)}
              className="text-left font-sans text-xs font-semibold text-accent"
            >
              {showEvidence ? "Ocultar evidência" : "Ver evidência"}
            </button>
            {showEvidence ? (
              <SidePanel.AIInsight>
                <span>{recommendation.evidence}</span>
                <span className="mt-1 block text-text-muted">Confiança da IA: {Math.round(recommendation.confidence * 100)}%</span>
              </SidePanel.AIInsight>
            ) : null}
          </SidePanel.Section>

          <SidePanel.Section>
            {editing ? (
              <div className="flex flex-col gap-2">
                <label className="font-sans text-xs font-medium text-text-muted" htmlFor="recommendation-note">
                  Nota
                </label>
                <textarea
                  id="recommendation-note"
                  value={draftNote}
                  onChange={(event) => setDraftNote(event.target.value)}
                  rows={3}
                  className="w-full rounded-ds border border-border bg-surface px-2.5 py-2 font-sans text-xs text-text focus-visible:outline-2 focus-visible:outline-accent"
                />
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setEditing(false)}>
                    Cancelar
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      onSaveNote(draftNote);
                      setEditing(false);
                    }}
                  >
                    Salvar
                  </Button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setEditing(true)} className="text-left font-sans text-xs font-semibold text-accent">
                Editar
              </button>
            )}
          </SidePanel.Section>

          <SidePanel.Actions>
            <Button variant="secondary" onClick={onDismiss}>
              {dismissLabel}
            </Button>
            <Button variant="primary" onClick={onExecute}>
              {recommendation.actionLabel}
            </Button>
          </SidePanel.Actions>
        </>
      ) : null}
    </SidePanel.Overlay>
  );
}
