import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  decideEnrichmentSuggestion,
  listEnrichmentSuggestions,
  undoEnrichmentSuggestion,
  type EnrichmentSuggestionDto,
  type EnrichmentSuggestionField,
} from "../../api/opportunity-enrichment-suggestions.js";
import { chaveDoNome } from "../../shared/vertical.js";
import { useVerticals } from "../../shared/VerticalFields.js";
import { Badge, Button, EmptyState, SkeletonStack, type BadgeVariant } from "./ui.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatDateOnly, formatEventDate } from "../../shared/datetime.js";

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
  subvertical: "Subvertical",
  description: "Descrição",
  deadline: "Prazo de entrega",
  procurement_modality: "Modalidade de compra",
  procurement_subtype: "Subtipo / critério",
  risks: "Risco",
};

/**
 * Achado 3 (revisão de interface, obra F2 UIF, 29/10/2026): vocabulário de proveniência único
 * com a C4 (`CompaniesPage.tsx`, coluna SOW/poder de compra) — data + rótulo de origem, numa
 * linha própria. `ia` usa o MESMO texto literal da C4 ("Gerado por IA"); `cnpj` NÃO é IA — é uma
 * consulta determinística à Receita Federal (`EnrichmentService.
 * proposeIrregularRegistrationRisk`) — chamar isso de "Gerado por IA" inventaria proveniência,
 * a mesma classe de erro que este achado proíbe para `confidence` (nunca populada, não exibida).
 */
const SOURCE_LABEL: Record<EnrichmentSuggestionDto["source"], string> = {
  ia: "Gerado por IA",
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

/**
 * Achado 6 (revisão de interface, obra F2 UIF): padrão de foco visível já usado na pasta
 * (`ui.tsx`, botão de fechar do `Dialog`) — replicado aqui, não inventado. Só nos três botões
 * de ação deste painel (Aceitar/Rejeitar/Desfazer); o `Button` partilhado por outras abas da
 * oportunidade (`PresalesPanel`, `StakeholdersPanel` etc.) não é tocado — fora do escopo desta
 * revisão, ver `/tmp/obra-f2/UIF-analise.md`.
 */
const FOCO_VISIVEL =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:-outline-offset-2";

/** Ordem de prioridade do achado 1: pendente > aceito/rejeitado (mesmo nível) > superada. */
const STATUS_PRIORIDADE: Record<EnrichmentSuggestionDto["status"], number> = {
  sugerido: 0,
  aceito: 1,
  rejeitado: 1,
  superada: 2,
};

/**
 * CRM-VIDEO1 D2: o prazo chega da API como texto ISO (`2027-01-19`); na tela vai em pt-BR, com o
 * mesmo formatador das outras datas (`formatDateOnly`, coluna `date` sem hora). Texto livre que não
 * é data (ex. "30 dias") passa como veio.
 */
const DATA_ISO = /^\d{4}-\d{2}-\d{2}(?:T.*)?$/;
function formatFieldValue(field: EnrichmentSuggestionField, value: string): string {
  return field === "deadline" && DATA_ISO.test(value.trim()) ? formatDateOnly(value.trim()) : value;
}

function formatCurrentValue(suggestion: EnrichmentSuggestionDto): string {
  if (suggestion.field === "risks") {
    const riscos = Array.isArray(suggestion.currentValue) ? suggestion.currentValue : [];
    if (riscos.length === 0) return "nenhum risco registrado ainda";
    return riscos.join(" · ");
  }
  const atual = typeof suggestion.currentValue === "string" ? suggestion.currentValue : null;
  return atual && atual.trim() ? formatFieldValue(suggestion.field, atual) : "campo vazio hoje";
}

/**
 * Achado 2: sugestão pendente cujo valor sugerido já é igual ao atual (ex. IA sugere "Pregão
 * Eletrônico" e o campo já é "Pregão Eletrônico") não é conflito — é a IA confirmando o que já
 * está lá. Decisão do dono (texto do contrato): mostrar "igual ao valor atual", nunca descartar
 * nem aplicar por omissão — Aceitar/Rejeitar continuam exigindo decisão explícita.
 */
function sugestaoIgualAoAtual(suggestion: EnrichmentSuggestionDto): boolean {
  if (suggestion.field === "risks") {
    return (
      Array.isArray(suggestion.currentValue) && suggestion.currentValue.includes(suggestion.value)
    );
  }
  return (
    typeof suggestion.currentValue === "string" && suggestion.currentValue === suggestion.value
  );
}

function provenanceLine(suggestion: EnrichmentSuggestionDto): string {
  return [formatEventDate(suggestion.createdAt), SOURCE_LABEL[suggestion.source]].join(" · ");
}

function SuggestionCard({
  opportunityId,
  suggestion,
  canDecide,
  onChanged,
  semIgualNoCadastro,
  onEscolherNaLista,
}: {
  opportunityId: string;
  suggestion: EnrichmentSuggestionDto;
  canDecide: boolean;
  onChanged: () => void;
  /** 0174: vertical sugerida sem item de mesmo nome — a IA não cria, a pessoa escolhe. */
  semIgualNoCadastro?: boolean;
  onEscolherNaLista?: () => void;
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
  const doCadastro = suggestion.field === "vertical" || suggestion.field === "subvertical";
  const escolherNaLista =
    onEscolherNaLista !== undefined &&
    doCadastro &&
    (semIgualNoCadastro === true || actionError !== null);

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
        Sugerido:{" "}
        <span className="text-text">{formatFieldValue(suggestion.field, suggestion.value)}</span>
        {suggestion.status === "sugerido" && sugestaoIgualAoAtual(suggestion) ? (
          <span className="text-text-muted"> (igual ao valor atual)</span>
        ) : null}
      </p>
      <p className="font-sans type-aux text-text-muted">{provenanceLine(suggestion)}</p>

      {actionError ? <InlineError message={actionError} /> : null}

      {suggestion.status === "sugerido" && canDecide ? (
        <div className="mt-1 flex gap-2">
          {escolherNaLista ? (
            <Button
              variant="primary"
              className={FOCO_VISIVEL}
              disabled={busy}
              onClick={onEscolherNaLista}
            >
              Escolher na lista
            </Button>
          ) : (
            <Button
              variant="primary"
              className={FOCO_VISIVEL}
              disabled={busy}
              onClick={() => decidir("aceito")}
            >
              Aceitar
            </Button>
          )}
          <Button
            variant="danger"
            className={FOCO_VISIVEL}
            disabled={busy}
            onClick={() => decidir("rejeitado")}
          >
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
          <Button variant="secondary" className={FOCO_VISIVEL} disabled={busy} onClick={desfazer}>
            Desfazer
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function EnrichmentSuggestionsPanel({
  opportunityId,
  onEscolherNaLista,
  onDecidido,
}: {
  opportunityId?: string;
  onEscolherNaLista?: () => void;
  onDecidido?: () => void;
}) {
  const [suggestions, setSuggestions] = useState<EnrichmentSuggestionDto[]>([]);
  const [canDecide, setCanDecide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [historicoAberto, setHistoricoAberto] = useState(false);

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

  const { verticals } = useVerticals(
    suggestions.some((s) => s.field === "vertical" || s.field === "subvertical"),
  );
  function semIgualNoCadastro(s: EnrichmentSuggestionDto): boolean {
    if (!verticals || (s.field !== "vertical" && s.field !== "subvertical")) return false;
    const itens = s.field === "vertical" ? verticals : verticals.flatMap((v) => v.subverticals);
    return !itens.some((i) => i.isActive && chaveDoNome(i.name) === chaveDoNome(s.value));
  }
  function depoisDeDecidir() {
    void load();
    onDecidido?.();
  }

  /**
   * Achado 1 (revisão de interface, obra F2 UIF): a tela mostra TODAS as sugestões, qualquer
   * status (decisão de C2, mantida) — mas quem abre a aba precisa ver primeiro o que exige
   * decisão, não histórico morto. Reordeno e separo aqui, no componente, porque o recolhimento
   * de "superada" num bloco à parte é estado de UI (aberto/fechado); o `orderBy` do backend
   * (`opportunity-enrichment-suggestions.service.ts:213-214`) continua existindo mas deixa de
   * importar, porque a ordem de chegada é sempre reordenada abaixo.
   */
  const { ativas, historico } = useMemo(() => {
    const porPrioridadeEEntao = (a: EnrichmentSuggestionDto, b: EnrichmentSuggestionDto) => {
      const porStatus = STATUS_PRIORIDADE[a.status] - STATUS_PRIORIDADE[b.status];
      if (porStatus !== 0) return porStatus;
      return FIELD_LABEL[a.field].localeCompare(FIELD_LABEL[b.field], "pt-BR");
    };
    const ativasList = suggestions.filter((s) => s.status !== "superada").sort(porPrioridadeEEntao);
    const historicoList = suggestions
      .filter((s) => s.status === "superada")
      .sort(porPrioridadeEEntao);
    return { ativas: ativasList, historico: historicoList };
  }, [suggestions]);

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
    <div className="flex flex-col gap-2.5">
      {ativas.length > 0 ? (
        <div className="flex flex-col gap-2" data-testid="enrichment-suggestions-list">
          {ativas.map((suggestion) => (
            <SuggestionCard
              key={suggestion.id}
              opportunityId={opportunityId}
              suggestion={suggestion}
              canDecide={canDecide}
              onChanged={depoisDeDecidir}
              semIgualNoCadastro={semIgualNoCadastro(suggestion)}
              onEscolherNaLista={onEscolherNaLista}
            />
          ))}
        </div>
      ) : null}

      {historico.length > 0 ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className={`self-start font-sans type-aux font-semibold text-text-soft hover:text-text ${FOCO_VISIVEL}`}
            aria-expanded={historicoAberto}
            onClick={() => setHistoricoAberto((aberto) => !aberto)}
          >
            Histórico ({historico.length})
          </button>
          {historicoAberto ? (
            <div className="flex flex-col gap-2" data-testid="enrichment-suggestions-historico">
              {historico.map((suggestion) => (
                <SuggestionCard
                  key={suggestion.id}
                  opportunityId={opportunityId}
                  suggestion={suggestion}
                  canDecide={canDecide}
                  onChanged={depoisDeDecidir}
                  semIgualNoCadastro={semIgualNoCadastro(suggestion)}
                  onEscolherNaLista={onEscolherNaLista}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
