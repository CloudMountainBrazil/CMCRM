import { useNavigate } from "@tanstack/react-router";
import { Badge, SkeletonStack } from "design-system";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { agentStatusBadge } from "./format";
import { useAdminData } from "./useAdminData";

const KIND_LABEL: Record<"autonomo" | "assistivo", string> = {
  autonomo: "Autônomo",
  assistivo: "Assistivo",
};

/**
 * Agentes de IA (Fase 12, `/app/admin/ai/agents`, doc 05 §9.7 "abrir
 * agente"). Lista os 7 agentes reais (doc 01 §10.2); só "Comunicação" abre
 * o editor completo nesta fase (rota nomeada `/app/admin/ai/agents/
 * communication`, mesmo padrão de `AdminIntegrationDetailPage` na Fase
 * 11) — os outros 6 ficam só com status visível, sem editor próprio
 * (escopo pragmático, doc 08 item 1).
 */
export function AdminAIAgentsPage() {
  const data = useAdminData();
  const navigate = useNavigate();
  const { showToast } = useToast();

  if (data.loading) {
    return (
      <AdminLayout active="agentes" title="Agentes de IA">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="agentes"
      title="Agentes de IA"
      description="Configure responsabilidades, ferramentas e autonomia."
      actions={
        <button
          type="button"
          onClick={() => showToast("Criar um novo agente fica fora do escopo deste protótipo.")}
          className="flex h-8 items-center rounded-ds bg-accent px-3 font-sans text-[13px] font-semibold text-accent-contrast hover:bg-accent-hover"
        >
          + Agente
        </button>
      }
    >
      <div className="overflow-x-auto rounded-ds border border-border">
        <table className="w-full border-collapse font-sans text-xs">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase text-text-muted">
              <th className="px-3 py-2">Nome</th>
              <th className="px-3 py-2">Tipo</th>
              <th className="px-3 py-2">Versão</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {data.agents.map((agent) => {
              const badge = agentStatusBadge(agent);
              const hasEditor = agent.id === "agent-comunicacao";
              return (
                <tr
                  key={agent.id}
                  onClick={hasEditor ? () => navigate({ to: "/app/admin/ai/agents/communication" }) : undefined}
                  className={hasEditor ? "cursor-pointer border-b border-border last:border-b-0 hover:bg-neutral-100" : "border-b border-border last:border-b-0"}
                >
                  <td className="px-3 py-2 font-medium text-text">{agent.name}</td>
                  <td className="px-3 py-2 text-text-muted">{KIND_LABEL[agent.kind]}</td>
                  <td className="px-3 py-2 text-text-muted">{agent.version}</td>
                  <td className="px-3 py-2">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </AdminLayout>
  );
}
