import { Button, SidePanel } from "design-system";
import type { TodayRecommendationDto } from "../../api/today.js";
import { formatConfidence } from "./format.js";

export interface RecommendationDetailPanelProps {
  recommendation: TodayRecommendationDto | null;
  recordLabel: string;
  onOpenChange: (open: boolean) => void;
  onExecute: () => void;
  onDismiss: () => void;
}

/**
 * Painel de detalhe da recomendação (doc 12 §3 Fase 2, adaptado de
 * `prototype/apps/web/src/pages/today/RecommendationDetailPanel.tsx`). Sem edição de nota —
 * `approvals`/`approval_items` (dado real, Fase 10 do Gate F) não tem campo de anotação; a
 * versão do protótipo era só mock, não um requisito real desta fase — removida em vez de
 * fingir persistência.
 */
export function RecommendationDetailPanel({
  recommendation,
  recordLabel,
  onOpenChange,
  onExecute,
  onDismiss,
}: RecommendationDetailPanelProps) {
  const confidenceLabel = recommendation ? formatConfidence(recommendation.confidence) : null;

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
            <SidePanel.KeyValue label="Agente" value={recommendation.agentKey ?? "—"} />
            {recommendation.reason ? (
              <SidePanel.KeyValue label="Motivo" value={recommendation.reason} />
            ) : null}
            {confidenceLabel ? (
              <SidePanel.KeyValue label="Confiança da IA" value={confidenceLabel} />
            ) : null}
          </SidePanel.Section>

          <SidePanel.Actions>
            <Button variant="secondary" onClick={onDismiss}>
              Ignorar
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
