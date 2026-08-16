import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useRef, useState } from "react";
import { Badge, type BadgeVariant, Button } from "design-system";
import { getAiRun, runAgent, type AgentTargetType, type AiRunDto } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";

const STATUS_BADGE: Record<string, { label: string; variant: BadgeVariant }> = {
  em_execucao: { label: "Em execução", variant: "warning" },
  concluido: { label: "Concluído", variant: "success" },
  falha: { label: "Falha", variant: "danger" },
  sem_provedor: { label: "Sem provedor de IA", variant: "inactive" },
  orcamento_excedido: { label: "Orçamento excedido", variant: "danger" },
};

/**
 * `/app/admin/ai/agents/communication/test` (Fase 10, doc 10 §3) — a 8ª rota antes
 * `StubPage`, única com caminho próprio no doc 09 §2. Testa o agente de Comunicação real
 * contra dado real (leitura de `communications` de um lead/empresa real, chamada de IA real)
 * — sempre `dry_run` (esta tela nunca cria efeito real, é ambiente de teste do agente).
 * Canal WhatsApp/e-mail em si segue sem credencial Meta real neste host (Fases 5/7) — não
 * bloqueia esta tela, que testa a LEITURA/resumo real de comunicações já existentes.
 */
export function AdminAiAgentCommunicationTestPage() {
  const [targetType, setTargetType] = useState<AgentTargetType>("lead");
  const [targetId, setTargetId] = useState("");
  const [triggering, setTriggering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<AiRunDto | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  async function handleTrigger() {
    if (!targetId.trim()) {
      setError("Informe o id real do lead/empresa a testar.");
      return;
    }
    setTriggering(true);
    setError(null);
    setRun(null);
    try {
      const { runId } = await runAgent("comunicacao", {
        targetType,
        targetId: targetId.trim(),
        mode: "dry_run",
      });
      const first = await getAiRun(runId);
      setRun(first);
      if (first.status === "em_execucao") {
        pollRef.current = window.setInterval(() => {
          getAiRun(runId).then((updated) => {
            setRun(updated);
            if (updated.status !== "em_execucao" && pollRef.current) {
              window.clearInterval(pollRef.current);
              pollRef.current = null;
            }
          });
        }, 2000);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível testar o agente.");
    } finally {
      setTriggering(false);
    }
  }

  return (
    <AdminLayout
      active="ia-skills"
      title="Testar: Comunicação"
      description="Teste real do agente de Comunicação — lê comunicações reais do alvo e resume, sem enviar nada (sempre dry-run)."
    >
      <div className="flex max-w-md flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <div className="flex gap-2">
          <select
            id="comm-test-target-type"
            value={targetType}
            onChange={(e) => setTargetType(e.target.value as AgentTargetType)}
            className="h-9 rounded-ds border border-border bg-surface px-2 font-sans text-sm text-text"
          >
            <option value="lead">Lead</option>
            <option value="company">Empresa</option>
          </select>
          <input
            id="comm-test-target-id"
            placeholder="id real"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className="h-9 flex-1 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
          />
        </div>
        <Button
          id="comm-test-trigger"
          variant="primary"
          className="self-start"
          disabled={triggering}
          onClick={() => void handleTrigger()}
        >
          {triggering ? "Testando…" : "Testar agente"}
        </Button>
        {error ? <InlineError message={error} /> : null}
      </div>

      {run ? (
        <div
          id="comm-test-result"
          className="flex flex-col gap-2 rounded-ds border border-accent bg-mist px-4 py-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-sans text-[13px] font-semibold text-text">Resultado real</span>
            <Badge variant={STATUS_BADGE[run.status]?.variant ?? "inactive"}>
              {STATUS_BADGE[run.status]?.label ?? run.status}
            </Badge>
          </div>
          {run.output?.summary ? (
            <p className="font-sans text-xs text-text">{String(run.output.summary)}</p>
          ) : null}
          {run.errorMessage ? (
            <InlineError message={run.errorMessage} className="text-[11px]" />
          ) : null}
        </div>
      ) : null}
    </AdminLayout>
  );
}
