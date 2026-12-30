import { textoDaIA } from "../../shared/textoDaIA.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useRef, useState } from "react";
import { getAiRun, runAgent, type AgentTargetType, type AiRunDto } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { Badge, type BadgeVariant, Button, Input, SectionCard, Select } from "./ui.js";

const TARGET_TYPE_OPTIONS = [
  { value: "lead", label: "Lead" },
  { value: "company", label: "Empresa" },
];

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
  const custo = useCustoDeIa("agente:comunicacao");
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
      setError("Informe o identificador do lead ou da empresa.");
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
      publishTitle
      description="Teste do agente de Comunicação: lê as comunicações do alvo e resume, sem enviar nada."
    >
      <SectionCard bodyClassName="formulario flex max-w-2xl flex-col gap-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[14rem_1fr]">
          <Select
            id="comm-test-target-type"
            value={targetType}
            onValueChange={(value) => setTargetType(value as AgentTargetType)}
            options={TARGET_TYPE_OPTIONS}
          />
          <Input
            id="comm-test-target-id"
            placeholder="identificador"
            aria-label="Identificador do alvo"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          />
        </div>
        <Button
          id="comm-test-trigger"
          variant="primary"
          className="self-start"
          disabled={triggering || custo.bloqueado}
          onClick={() => void handleTrigger()}
        >
          {triggering ? "Testando…" : "Testar agente"}
        </Button>
        <AvisoDeCustoDeIa custo={custo} />
        {error ? <InlineError message={error} /> : null}
      </SectionCard>

      {run ? (
        <div
          id="comm-test-result"
          className="flex flex-col gap-2 rounded-lg border border-accent bg-mist px-4 py-3"
        >
          <div className="flex items-center justify-between">
            <span className="type-card-title text-text">Resultado real</span>
            <Badge variant={STATUS_BADGE[run.status]?.variant ?? "inactive"}>
              {STATUS_BADGE[run.status]?.label ?? run.status}
            </Badge>
          </div>
          {run.output?.summary ? (
            <p className="font-sans type-aux text-text">{textoDaIA(String(run.output.summary))}</p>
          ) : null}
          {run.errorMessage ? (
            <InlineError message={textoDaIA(run.errorMessage)} className="type-aux" />
          ) : null}
        </div>
      ) : null}
    </AdminLayout>
  );
}
