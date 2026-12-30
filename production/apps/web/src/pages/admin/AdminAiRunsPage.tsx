import { textoDaIA } from "../../shared/textoDaIA.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError, repetirSe } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import {
  Badge,
  type BadgeVariant,
  Button,
  EmptyState,
  SectionCard,
  Select,
  SkeletonStack,
  Field,
} from "./ui.js";
import {
  getAiRun,
  listAgents,
  listAiRuns,
  runAgent,
  type AgentDto,
  type AgentRunMode,
  type AgentTargetType,
  type AiRunDto,
} from "../../api/ai.js";
import { searchGlobal, type SearchResultDto } from "../../api/search.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatPercentFromRatio } from "../../shared/number.js";
import { formatUsd } from "../../shared/currency.js";
import {
  AGENTE_LABEL,
  AUTOR_DA_EXECUCAO_OPTIONS,
  MODO_EXECUCAO_LABEL,
  TIPO_ALVO_LABEL,
  porAutor,
  rotuloDe,
  type AutorDaExecucao,
} from "../../shared/rotulos.js";

const STATUS_BADGE: Record<string, { label: string; variant: BadgeVariant }> = {
  em_execucao: { label: "Em execução", variant: "warning" },
  concluido: { label: "Concluído", variant: "success" },
  aguardando_aprovacao: { label: "Aguardando aprovação", variant: "warning" },
  aprovado: { label: "Aprovado", variant: "success" },
  rejeitado: { label: "Rejeitado", variant: "danger" },
  executado: { label: "Executado", variant: "success" },
  falha_execucao: { label: "Falha na execução do efeito", variant: "danger" },
  falha: { label: "Falha", variant: "danger" },
  sem_provedor: { label: "Sem provedor de IA", variant: "inactive" },
  orcamento_excedido: { label: "Orçamento excedido", variant: "danger" },
  truncado: { label: "Parada no limite", variant: "warning" },
};

/** Radix `Select.Item` proíbe `value=""` (reservado internamente para "limpar seleção") — sentinela não vazia, convertida para `""` só no estado (mesmo padrão de `AdminAuditTrailPage.tsx`). */
const NO_TARGET = "sem-alvo";

const TARGET_TYPE_OPTIONS = [
  { value: NO_TARGET, label: "Sem alvo específico" },
  { value: "lead", label: "Lead" },
  { value: "opportunity", label: "Oportunidade" },
  { value: "company", label: "Empresa" },
];

const MODE_OPTIONS = [
  { value: "dry_run", label: "Simulação (não chama a IA)" },
  { value: "teste_real", label: "Teste real, sem efeito (chama o modelo, não cria aprovação)" },
  { value: "real", label: "Real (produção)" },
];

function statusBadge(status: string) {
  return STATUS_BADGE[status] ?? { label: status, variant: "inactive" as BadgeVariant };
}

function queryParam(name: string): string {
  return new URLSearchParams(window.location.search).get(name) ?? "";
}

/**
 * `/app/admin/ai/runs` (Fase 10, doc 10 §3) — era `StubPage`. Trace REAL de execuções (doc 01
 * §10.6) + disparo real de uma nova execução (dry-run ou real). Após disparar, faz polling
 * real em `GET /ai-runs/:id` até sair de `'em_execucao'` (mesmo padrão de `documents-and-
 * meetings`, Fase 6) — a chamada de IA acontece de verdade no worker do Temporal.
 */
/**
 * Fase 8 do doc 19: função pura, fora do componente, pelo mesmo motivo que a Fase 7 extraiu
 * duas — juntar a condição de vazio com a de erro dentro do JSX empurrou a complexidade
 * cognitiva do componente de 15 para 16, e o lint do `web` trata isso como erro, não warning.
 * A regra em si é a do §5.1.5: quem falhou ao ler não afirma que não há nada.
 */
function deveAfirmarQueNaoHaExecucoes(runs: AiRunDto[], erro: string | null): boolean {
  return runs.length === 0 && podeAfirmarVazio(erro);
}

/**
 * CMCRM-051: chegar aqui pelo botão "Testar" (que sempre passa `agentKey` na URL, ver
 * `AdminAiSkillsPage.tsx`) abria em `dry_run`, que nem chama o provedor — quem queria testar o
 * julgamento real do modelo sem efeito real precisava saber trocar para `teste_real` à mão.
 */
function modoInicial(agentKeyNaUrl: string): AgentRunMode {
  return agentKeyNaUrl ? "teste_real" : "dry_run";
}

function agentOptionsFrom(agents: AgentDto[]) {
  return agents.map((agent) => ({ value: agent.key, label: agent.name }));
}

function precisaDeAlvo(
  targetType: AgentTargetType | typeof NO_TARGET,
): targetType is "lead" | "opportunity" | "company" {
  return targetType !== NO_TARGET && targetType !== "none";
}

const TARGET_SEARCH_DEBOUNCE_MS = 250;

/**
 * CMCRM-051 — substitui o campo de uuid livre do alvo (o admin precisava já ter o id de outro
 * lugar) por busca pelo nome, reaproveitando a mesma busca global do ⌘K (`GET /search`, doc 14
 * Fase 7) filtrada ao tipo de alvo escolhido — mesmo padrão de `CompanySearchField.tsx`
 * (`CreateOpportunityDialog`/`ConvertLeadDialog`), aqui sem promover a um componente
 * compartilhado pelo mesmo motivo que ele próprio já não é: só este consumidor existe.
 */
function TargetSearchField({
  targetType,
  onSelect,
}: {
  targetType: "lead" | "opportunity" | "company";
  onSelect: (result: SearchResultDto) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultDto[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!query.trim()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado abaixo: busca real com debounce de 250ms, mesmo padrão de `CompanySearchField.tsx`, não um fetch simples de `useAsyncData`.
      setResults([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const handle = setTimeout(async () => {
      const data = await searchGlobal(query);
      if (!cancelled) {
        setResults(data.filter((result) => result.type === targetType));
        setLoading(false);
      }
    }, TARGET_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [query, targetType]);

  return (
    <div className="relative flex flex-col gap-1.5">
      <label htmlFor="run-target-search" className="type-aux text-text-soft">
        Alvo
      </label>
      <input
        id="run-target-search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="buscar alvo pelo nome"
        autoComplete="off"
        className="h-[34px] w-64 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
      />
      {open && query.trim() ? (
        <div className="absolute top-full z-10 mt-1 max-h-48 w-64 overflow-y-auto rounded-lg border border-border bg-surface shadow-sm">
          {loading ? (
            <p className="px-2.5 py-2 font-sans type-aux text-text-muted">Buscando…</p>
          ) : results.length === 0 ? (
            <p className="px-2.5 py-2 font-sans type-aux text-text-muted">Nada encontrado.</p>
          ) : (
            results.map((result) => (
              <button
                key={result.id}
                type="button"
                className="flex w-full flex-col items-start px-2.5 py-1.5 text-left hover:bg-mist"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSelect(result);
                  setQuery(result.title);
                  setOpen(false);
                }}
              >
                <span className="font-sans text-xs font-semibold text-text">{result.title}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Só existe campo de busca quando o tipo de alvo exige um (lead/oportunidade/empresa) — fora de `AdminAiRunsPage` para não somar mais um ramo à complexidade cognitiva dela (doc 19 Fase 8, mesmo motivo de `deveAfirmarQueNaoHaExecucoes`). */
function TargetField({
  targetType,
  onSelect,
}: {
  targetType: AgentTargetType | typeof NO_TARGET;
  onSelect: (result: SearchResultDto) => void;
}) {
  if (!precisaDeAlvo(targetType)) return null;
  return <TargetSearchField key={targetType} targetType={targetType} onSelect={onSelect} />;
}

export function AdminAiRunsPage() {
  const [runs, setRuns] = useState<AiRunDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AiRunDto | null>(null);
  const [generation, setGeneration] = useState(0);
  const [autor, setAutor] = useState<AutorDaExecucao>("tudo");

  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [agentKey, setAgentKey] = useState(queryParam("agentKey") || "assistente-comercial");
  const [targetType, setTargetType] = useState<AgentTargetType | typeof NO_TARGET>(NO_TARGET);
  const [targetId, setTargetId] = useState("");
  const [mode, setMode] = useState<AgentRunMode>(modoInicial(queryParam("agentKey")));
  const custo = useCustoDeIa(`agente:${agentKey}`);
  const [triggering, setTriggering] = useState(false);
  const [pollingRunId, setPollingRunId] = useState<string | null>(null);

  useEffect(() => {
    listAgents()
      .then(setAgents)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    listAiRuns()
      .then((data) => !cancelled && setRuns(data))
      .catch((err) => !cancelled && setError(mensagemDeCarregamento(err, "as execuções")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [generation]);

  useEffect(() => {
    if (!pollingRunId) return;
    const runId = pollingRunId;
    let cancelled = false;

    async function pollOnce() {
      try {
        const run = await getAiRun(runId);
        if (cancelled) return;
        setSelected(run);
        if (run.status !== "em_execucao") {
          setPollingRunId(null);
          setGeneration((g) => g + 1);
        }
      } catch {
        // mesmo comportamento anterior (.catch(() => undefined)): falha de polling é silenciosa.
      }
    }

    const interval = setInterval(() => {
      void pollOnce();
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [pollingRunId]);

  async function handleTrigger() {
    setTriggering(true);
    setError(null);
    try {
      const { runId } = await runAgent(agentKey, {
        targetType: targetType === NO_TARGET ? undefined : targetType,
        targetId: targetId || undefined,
        mode,
      });
      const run = await getAiRun(runId);
      setSelected(run);
      if (run.status === "em_execucao") setPollingRunId(runId);
      setGeneration((g) => g + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível disparar a execução.");
    } finally {
      setTriggering(false);
    }
  }

  if (loading) {
    return (
      <AdminLayout active="ia-execucoes" title="Execuções" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-execucoes"
      title="Execuções"
      publishTitle
      description="Registro de cada execução de agente — a simulação não chama a IA; o teste real chama a IA sem criar aprovação nem efeito; o modo real segue o fluxo normal."
    >
      <SectionCard title="Nova execução" headingLevel={3} bodyClassName="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Agente" htmlFor="run-agent-key">
            <Select
              id="run-agent-key"
              value={agentKey}
              onValueChange={setAgentKey}
              options={agentOptionsFrom(agents)}
              className="w-56"
            />
          </Field>
          <Field label="Tipo de alvo" htmlFor="run-target-type">
            <Select
              id="run-target-type"
              value={targetType}
              onValueChange={(value) => {
                setTargetType(value as AgentTargetType | typeof NO_TARGET);
                setTargetId("");
              }}
              options={TARGET_TYPE_OPTIONS}
              className="w-44"
            />
          </Field>
          <TargetField targetType={targetType} onSelect={(result) => setTargetId(result.id)} />
          <Field label="Modo" htmlFor="run-mode">
            <Select
              id="run-mode"
              value={mode}
              onValueChange={(value) => setMode(value as AgentRunMode)}
              options={MODE_OPTIONS}
              className="w-64"
            />
          </Field>
          <Button
            id="run-trigger-button"
            variant="primary"
            className="h-[34px] px-3 type-aux"
            disabled={triggering || custo.bloqueado}
            onClick={() => void handleTrigger()}
          >
            {triggering ? "Executando…" : "Executar"}
          </Button>
          <AvisoDeCustoDeIa custo={custo} />
        </div>
        {error ? <InlineError message={error} onRetry={repetirSe(!runs.length)} /> : null}
      </SectionCard>

      {selected ? (
        <div
          id="run-detail-panel"
          className="flex flex-col gap-2 rounded-lg border border-accent bg-mist px-4 py-3"
        >
          <div className="flex items-center justify-between">
            <span className="type-card-title text-text">
              Detalhe da execução{" "}
              <span className="type-aux text-text-muted">
                {rotuloDe(AGENTE_LABEL, selected.agentKey)} ·{" "}
                {formatEventTimestamp(selected.createdAt)}
              </span>
            </span>
            <Badge variant={statusBadge(selected.status).variant}>
              {statusBadge(selected.status).label}
            </Badge>
          </div>
          {selected.output?.summary ? (
            <p className="font-sans type-aux text-text">
              {textoDaIA(String(selected.output.summary))}
            </p>
          ) : null}
          {selected.evidence ? (
            <p className="rounded-lg bg-surface px-3 py-2 font-sans type-aux italic text-text-soft">
              Evidência: {textoDaIA(selected.evidence)}
            </p>
          ) : null}
          {selected.confidence ? (
            <p className="type-aux text-text-muted">
              Confiança: {formatPercentFromRatio(Number(selected.confidence))}
            </p>
          ) : null}
          {selected.errorMessage ? (
            <InlineError
              message={textoDaIA(`Erro: ${selected.errorMessage}`)}
              className="type-aux"
            />
          ) : null}
          <p className="type-aux text-text-muted">
            Uso de IA: {selected.tokensInput ?? "-"} de entrada e {selected.tokensOutput ?? "-"} de
            saída · Custo real: {formatUsd(selected.costUsd ? Number(selected.costUsd) : 0)} · Modo:{" "}
            {rotuloDe(MODO_EXECUCAO_LABEL, selected.mode)}
          </p>
        </div>
      ) : null}

      {deveAfirmarQueNaoHaExecucoes(runs, error) ? (
        <EmptyState
          title="Nenhuma execução ainda"
          description="Dispare a primeira execução acima."
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          <Select
            aria-label="Filtrar por quem pediu"
            value={autor}
            onValueChange={(value) => setAutor(value as AutorDaExecucao)}
            options={AUTOR_DA_EXECUCAO_OPTIONS}
            className="w-48"
          />
          {porAutor(runs, autor).map((run) => (
            <button
              key={run.id}
              type="button"
              onClick={() => setSelected(run)}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-left hover:bg-mist"
            >
              <span className="font-sans type-aux text-text">
                {run.createdByName ?? "Automática"} · {rotuloDe(AGENTE_LABEL, run.agentKey)} ·{" "}
                {rotuloDe(MODO_EXECUCAO_LABEL, run.mode)}{" "}
                {run.targetType && run.targetType !== "none"
                  ? `· ${rotuloDe(TIPO_ALVO_LABEL, run.targetType)}`
                  : ""}
              </span>
              <span className="flex items-center gap-2">
                <span className="type-aux text-text-muted">
                  {formatEventTimestamp(run.createdAt)}
                </span>
                <Badge variant={statusBadge(run.status).variant}>
                  {statusBadge(run.status).label}
                </Badge>
              </span>
            </button>
          ))}
        </div>
      )}
    </AdminLayout>
  );
}
