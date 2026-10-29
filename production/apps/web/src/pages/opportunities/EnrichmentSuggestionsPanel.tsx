import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  decideEnrichmentSuggestion,
  listEnrichmentSuggestions,
  undoEnrichmentSuggestion,
  type EnrichmentSuggestionDto,
  type EnrichmentSuggestionField,
} from "../../api/opportunity-enrichment-suggestions.js";
import { Badge, Button, EmptyState, SkeletonStack, type BadgeVariant } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";

/**
 * Fase 2 do roadmap, tarefa C2 — tela de revisão do enriquecimento da oportunidade por
 * edital (`opportunity_enrichment_suggestions`). Até esta fase, toda sugestão gravada pela
 * IA (ou pelo enriquecimento de CNPJ) ficava `'sugerido'` para sempre — ninguém revisava.
 *
 * Catálogo local consultado antes de escrever componente novo: `StakeholdersPanel.tsx`
 * (padrão de aba inteira com listas + estado vazio/carregando/erro) e `ValueTrailPanel.tsx`
 * (trilha com proveniência). Nenhum componente novo de UI — reaproveita `Badge`/`Button`/
 * `EmptyState`/`SkeletonStack` de `ui.tsx` e `InlineError` de `shared/`.
 */

const FIELD_LABEL: Record<EnrichmentSuggestionField, string> = {
  // Mesmos rótulos já usados em `PresalesPanel.tsx` para os mesmos nomes de campo
  // (`ProjectSheet`) — vocabulário único do produto para o mesmo dado.
  vertical: "Vertical",
  description: "Descrição",
  deadline: "Prazo de entrega",
  procurement_modality: "Modalidade de compra",
  procurement_subtype: "Subtipo / critério",
  risks: "Risco",
};

const SOURCE_LABEL: Record<EnrichmentSuggestionDto["source"], string> = {
  ia: "leitura do edital por IA",
  cnpj: "situação cadastral (Receita Federal)",
};

const STATUS_BADGE: Record<
  EnrichmentSuggestionDto["status"],
  { variant: BadgeVariant; label: string }
> = {
  sugerido: { variant: "warning", label: "Pendente" },
  aceito: { variant: "success", label: "Aceito" },
  rejeitado: { variant: "danger", label: "Rejeitado" },
  superada: { variant: "inactive", label: "Superada" },
};

function formatCurrentValue(suggestion: EnrichmentSuggestionDto): string {
  if (suggestion.field === "risks") {
    const riscos = Array.isArray(suggestion.currentValue) ? suggestion.currentValue : [];
    if (riscos.length === 0) return "nenhum risco registrado ainda";
    return riscos.join(" · ");
  }
  const atual = typeof suggestion.currentValue === "string" ? suggestion.currentValue : null;
  return atual && atual.trim() ? atual : "campo vazio hoje";
}

function SuggestionCard({
  opportunityId,
  suggestion,
  canDecide,
  onChanged,
}: {
  opportunityId: string;
  suggestion: EnrichmentSuggestionDto;
  canDecide: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const decidir = useCallback(
    (decision: "aceito" | "rejeitado") => {
      setBusy(true);
      setActionError(null);
      decideEnrichmentSuggestion(opportunityId, suggestion.id, decision)
        .then(onChanged)
        .catch((err) => {
          setActionError(
            err instanceof ApiError ? err.message : "Não foi possível decidir a sugestão.",
          );
        })
        .finally(() => setBusy(false));
    },
    [opportunityId, suggestion, onChanged],
  );

  const desfazer = useCallback(() => {
    setBusy(true);
    setActionError(null);
    undoEnrichmentSuggestion(opportunityId, suggestion.id)
      .then(onChanged)
      .catch((err) => {
        setActionError(
          err instanceof ApiError ? err.message : "Não foi possível desfazer a sugestão.",
        );
      })
      .finally(() => setBusy(false));
  }, [opportunityId, suggestion, onChanged]);

  const badge = STATUS_BADGE[suggestion.status];

  return (
    <div
      data-testid="enrichment-suggestion-card"
      data-status={suggestion.status}
      className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-sans type-aux font-semibold text-text">
          {FIELD_LABEL[suggestion.field]}
        </span>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>

      <p className="font-sans type-aux text-text-soft">
        Atual: <span className="text-text">{formatCurrentValue(suggestion)}</span>
      </p>
      <p className="font-sans type-aux text-text-soft">
        Sugerido ({SOURCE_LABEL[suggestion.source]}):{" "}
        <span className="text-text">{suggestion.value}</span>
      </p>

      {actionError ? <InlineError message={actionError} /> : null}

      {suggestion.status === "sugerido" && canDecide ? (
        <div className="mt-1 flex gap-2">
          <Button variant="primary" disabled={busy} onClick={() => decidir("aceito")}>
            Aceitar
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => decidir("rejeitado")}>
            Rejeitar
          </Button>
        </div>
      ) : null}
      {suggestion.status === "sugerido" && !canDecide ? (
        <p className="font-sans type-aux text-text-muted">
          Só quem edita esta oportunidade pode decidir.
        </p>
      ) : null}

      {suggestion.status === "aceito" && canDecide ? (
        <div className="mt-1">
          <Button variant="secondary" disabled={busy} onClick={desfazer}>
            Desfazer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function EnrichmentSuggestionsPanel({ opportunityId }: { opportunityId?: string }) {
  const [suggestions, setSuggestions] = useState<EnrichmentSuggestionDto[]>([]);
  const [canDecide, setCanDecide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!opportunityId) return Promise.resolve();
    return listEnrichmentSuggestions(opportunityId)
      .then((resposta) => {
        setSuggestions(resposta.suggestions);
        setCanDecide(resposta.canDecide);
        setLoadError(null);
      })
      .catch((err) => {
        // Nunca vazio quando a chamada falhou: estado de erro próprio, não uma lista vazia
        // que pareceria dizer "nenhuma sugestão" quando na verdade a API falhou.
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Não foi possível carregar as sugestões de enriquecimento.",
        );
      })
      .finally(() => setLoading(false));
  }, [opportunityId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!opportunityId) return null;
  if (loading) return <SkeletonStack />;
  if (loadError) return <InlineError message={loadError} variant="banner" />;

  if (suggestions.length === 0) {
    return (
      <EmptyState
        title="Nenhuma sugestão de enriquecimento ainda"
        description="Esta oportunidade ainda não tem sugestão de campo vinda de um edital processado ou do enriquecimento de CNPJ."
      />
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="enrichment-suggestions-list">
      {suggestions.map((suggestion) => (
        <SuggestionCard
          key={suggestion.id}
          opportunityId={opportunityId}
          suggestion={suggestion}
          canDecide={canDecide}
          onChanged={load}
        />
      ))}
    </div>
  );
}
