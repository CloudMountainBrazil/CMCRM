import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, type BadgeVariant, Button, SkeletonStack } from "design-system";
import { listAgents, type AgentDto } from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";

const SUPPORT_BADGE: Record<
  AgentDto["realExecutionSupport"],
  { label: string; variant: BadgeVariant }
> = {
  full: { label: "Execução real ponta a ponta", variant: "success" },
  read_only: { label: "Leitura + IA real (informativo)", variant: "warning" },
  catalog_only: { label: "Catalogado — sem prova real nesta fase", variant: "inactive" },
};

/**
 * `/app/admin/ai/skills` (Fase 10, doc 10 §3) — era `StubPage` (doc 09 §2). Catálogo real dos
 * 8 agentes (7 da Release 1, doc 01 §10.2 + Inteligência de Conta, doc 12 Fase 16),
 * skills/ferramentas reais e o que cada um prova de ponta a ponta nesta fase
 * (`realExecutionSupport`, honesto — nem todos têm efeito real provado). "Testar" leva para
 * `/app/admin/ai/runs` já filtrado pelo agente (mesma tela dispara execução real).
 */
export function AdminAiSkillsPage() {
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAgents()
      .then(setAgents)
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : "Não foi possível carregar os agentes."),
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <AdminLayout active="ia-skills" title="Agentes e skills">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-skills"
      title="Agentes e skills"
      description="Catálogo real dos 8 agentes (7 da Release 1, doc 01 §10.2 + Inteligência de Conta, doc 12 Fase 16) — responsabilidades, skills, ferramentas autorizadas e autonomia baseline."
    >
      {error ? <InlineError message={error} /> : null}
      <div className="flex flex-col gap-3">
        {agents.map((agent) => (
          <div
            key={agent.key}
            className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-4 py-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-sans text-[13px] font-semibold text-text">{agent.name}</div>
                <p className="font-sans text-xs text-text-soft">{agent.description}</p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <Badge variant={agent.enabled ? "success" : "inactive"}>
                  {agent.enabled ? "Habilitado" : "Desabilitado"}
                </Badge>
                <Badge variant={SUPPORT_BADGE[agent.realExecutionSupport].variant}>
                  {SUPPORT_BADGE[agent.realExecutionSupport].label}
                </Badge>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {agent.skills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-mist px-2 py-0.5 font-sans text-[11px] text-text-soft"
                >
                  {skill}
                </span>
              ))}
            </div>
            <p className="font-sans text-[11px] text-text-muted">
              Ferramentas: {agent.tools.join(", ")} · Autonomia baseline: {agent.autonomyLevel} (
              {agent.baselineActionLabel})
            </p>
            <div>
              <a
                href={
                  agent.key === "comunicacao"
                    ? "/app/admin/ai/agents/communication/test"
                    : `/app/admin/ai/runs?agentKey=${agent.key}`
                }
              >
                <Button variant="secondary" className="h-7 px-2.5 text-[11px]">
                  Testar
                </Button>
              </a>
            </div>
          </div>
        ))}
      </div>
    </AdminLayout>
  );
}
