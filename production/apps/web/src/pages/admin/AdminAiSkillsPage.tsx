import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, type BadgeVariant, Button, SkeletonStack } from "./ui.js";
import { listAgents, type AgentDto } from "../../api/ai.js";
import { AdminLayout } from "./AdminLayout.js";

const SUPPORT_BADGE: Record<
  AgentDto["realExecutionSupport"],
  { label: string; variant: BadgeVariant }
> = {
  full: { label: "Execução real ponta a ponta", variant: "success" },
  read_only: { label: "Leitura + IA real (informativo)", variant: "warning" },
  catalog_only: { label: "Catalogado — sem prova real nesta fase", variant: "inactive" },
};

/** CMCRM-009: `autonomyLevel` é o enum interno (`automatico_informativo`...) — mesmos rótulos da tela Autonomia. */
const AUTONOMY_LABEL: Record<AgentDto["autonomyLevel"], string> = {
  automatico_informativo: "Automático (informativo)",
  pacote_aprovacao: "Pacote de aprovação",
  aprovacao_antes_envio: "Aprovação antes do envio",
  sempre_humana: "Sempre humana",
  n5_opcional: "N5 opcional",
};

/** CMCRM-010: nunca escreva a contagem a mão — ela conta `agents`, a resposta real da API. */
function contagemDeAgentes(total: number): string {
  return total > 0 ? `dos ${total} agentes` : "dos agentes";
}

/**
 * `/app/admin/ai/skills` (Fase 10, doc 10 §3) — era `StubPage` (doc 09 §2). Catálogo real dos
 * agentes de IA do produto (contagem vem de `AGENT_CATALOG`, nunca escrita a mão — achado
 * CMCRM-010: ficou presa em "8" quando o Copiloto chegou como 9º agente), skills reais e o que
 * cada um prova de ponta a ponta nesta fase (`realExecutionSupport`, honesto — nem todos têm
 * efeito real provado). "Testar" leva para `/app/admin/ai/runs` já filtrado pelo agente (mesma
 * tela dispara execução real). CMCRM-009: `agent.tools` (nome de função interna, ex.
 * `list_my_open_tasks`) não vira tela — é jargão que o cliente não precisa ver.
 */
export function AdminAiSkillsPage() {
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAgents()
      .then(setAgents)
      .catch((err) => setError(mensagemDeCarregamento(err, "os agentes")))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <AdminLayout active="ia-skills" title="Agentes e skills" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-skills"
      title="Agentes e skills"
      publishTitle
      description={`Catálogo real ${contagemDeAgentes(agents.length)} de IA do produto — responsabilidades, skills, ferramentas autorizadas e autonomia baseline.`}
    >
      {error ? <InlineError message={error} /> : null}
      <div className="flex flex-col gap-3">
        {agents.map((agent) => (
          <div
            key={agent.key}
            className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="type-card-title text-text">{agent.name}</div>
                <p className="font-sans type-aux text-text-soft">{agent.description}</p>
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
                  className="rounded-full bg-mist px-2 py-0.5 type-badge text-text-soft"
                >
                  {skill}
                </span>
              ))}
            </div>
            <p className="type-aux text-text-muted">
              Autonomia baseline: {AUTONOMY_LABEL[agent.autonomyLevel]} —{" "}
              {agent.baselineActionLabel}
            </p>
            <div>
              <a
                href={
                  agent.key === "comunicacao"
                    ? "/app/admin/ai/agents/communication/test"
                    : `/app/admin/ai/runs?agentKey=${agent.key}`
                }
              >
                <Button variant="secondary" className="px-2.5 py-1 type-button-sm">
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
