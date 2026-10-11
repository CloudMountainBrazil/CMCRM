import { mensagemDeCarregamento, podeAfirmarVazio } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import {
  Badge,
  type BadgeVariant,
  Button,
  EmptyState,
  Input,
  SectionCard,
  Select,
  SkeletonStack,
} from "./ui.js";
import {
  getAiRun,
  listAiRuns,
  runAgent,
  type AgentRunMode,
  type AgentTargetType,
  type AiRunDto,
} from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatPercentFromRatio } from "../../shared/number.js";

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
};

/** Radix `Select.Item` proíbe `value=""` (reservado internamente para "limpar seleção") — sentinela não vazia, convertida para `""` só no estado (mesmo padrão de `AdminAuditTrailPage.tsx`). */
const NO_TARGET = "sem-alvo";

const AGENT_OPTIONS = [
  { value: "assistente-comercial", label: "Assistente Comercial" },
  { value: "comunicacao", label: "Comunicação" },
  { value: "reunioes", label: "Reuniões" },
  { value: "inteligencia-oportunidade", label: "Inteligência de Oportunidade" },
  { value: "atendimento-inicial-whatsapp", label: "Atendimento Inicial WhatsApp" },
  { value: "qualidade-crm", label: "Qualidade do CRM" },
  { value: "gestor-comercial", label: "Gestor Comercial" },
];

const TARGET_TYPE_OPTIONS = [
  { value: NO_TARGET, label: "Sem alvo específico" },
  { value: "lead", label: "Lead" },
  { value: "opportunity", label: "Oportunidade" },
  { value: "company", label: "Empresa" },
];

const MODE_OPTIONS = [
  { value: "dry_run", label: "Dry-run (trace, sem efeito real)" },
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

export function AdminAiRunsPage() {
  const [runs, setRuns] = useState<AiRunDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AiRunDto | null>(null);
  const [generation, setGeneration] = useState(0);

  const [agentKey, setAgentKey] = useState(queryParam("agentKey") || "assistente-comercial");
  const [targetType, setTargetType] = useState<AgentTargetType | typeof NO_TARGET>(NO_TARGET);
  const [targetId, setTargetId] = useState("");
  const [mode, setMode] = useState<AgentRunMode>("dry_run");
  const [triggering, setTriggering] = useState(false);
  const [pollingRunId, setPollingRunId] = useState<string | null>(null);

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
      <AdminLayout active="ia-execucoes" title="Execuções (trace)" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-execucoes"
      title="Execuções (trace)"
      publishTitle
      description="Trace real de cada execução de agente — dry-run testa sem criar aprovação/efeito; mode real segue o fluxo de produção."
    >
      <SectionCard title="Nova execução" headingLevel={3} bodyClassName="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Select
            id="run-agent-key"
            value={agentKey}
            onValueChange={setAgentKey}
            options={AGENT_OPTIONS}
            className="w-56"
          />
          <Select
            id="run-target-type"
            value={targetType}
            onValueChange={(value) => setTargetType(value as AgentTargetType | typeof NO_TARGET)}
            options={TARGET_TYPE_OPTIONS}
            className="w-44"
          />
          <Input
            id="run-target-id"
            placeholder="id do alvo (uuid, opcional)"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className="w-64"
          />
          <Select
            id="run-mode"
            value={mode}
            onValueChange={(value) => setMode(value as AgentRunMode)}
            options={MODE_OPTIONS}
            className="w-64"
          />
          <Button
            id="run-trigger-button"
            variant="primary"
            className="h-[38px] px-3 text-xs"
            disabled={triggering}
            onClick={() => void handleTrigger()}
          >
            {triggering ? "Executando…" : "Executar"}
          </Button>
        </div>
        {error ? <InlineError message={error} /> : null}
      </SectionCard>

      {selected ? (
        <div
          id="run-detail-panel"
          className="flex flex-col gap-2 rounded-lg border border-accent bg-mist px-4 py-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-sans text-[13px] font-semibold text-text">
              Trace da execução{" "}
              <span className="font-mono text-[11px] text-text-muted">
                {selected.id.slice(0, 8)}
              </span>
            </span>
            <Badge variant={statusBadge(selected.status).variant}>
              {statusBadge(selected.status).label}
            </Badge>
          </div>
          {selected.output?.summary ? (
            <p className="font-sans text-xs text-text">{String(selected.output.summary)}</p>
          ) : null}
          {selected.evidence ? (
            <p className="rounded-lg bg-surface px-3 py-2 font-sans text-xs italic text-text-soft">
              Evidência: {selected.evidence}
            </p>
          ) : null}
          {selected.confidence ? (
            <p className="font-sans text-[11px] text-text-muted">
              Confiança: {formatPercentFromRatio(Number(selected.confidence))}
            </p>
          ) : null}
          {selected.errorMessage ? (
            <InlineError message={`Erro: ${selected.errorMessage}`} className="text-[11px]" />
          ) : null}
          <p className="font-mono text-[11px] text-text-muted">
            Tokens: {selected.tokensInput ?? "-"} in / {selected.tokensOutput ?? "-"} out · Custo
            real: US$ {selected.costUsd ? Number(selected.costUsd).toFixed(6) : "0"} · Modo:{" "}
            {selected.mode}
          </p>
        </div>
      ) : null}

      {deveAfirmarQueNaoHaExecucoes(runs, error) ? (
        <EmptyState
          title="Nenhuma execução ainda"
          description="Dispare a primeira execução real acima."
        />
      ) : (
        <div className="flex flex-col gap-1.5">
          {runs.map((run) => (
            <button
              key={run.id}
              type="button"
              onClick={() => setSelected(run)}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-left hover:bg-mist"
            >
              <span className="font-sans text-xs text-text">
                {run.agentKey} · {run.mode} {run.targetType ? `· ${run.targetType}` : ""}
              </span>
              <span className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-text-muted">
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
