import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Badge, Button, SkeletonStack } from "design-system";
import type { Integration } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { integrationBadge, integrationBadgeStatus } from "./format";
import { useAdminData } from "./useAdminData";

const CONNECT_DELAY_MS = 900;
const NAMED_ROUTE_PROVIDERS = new Set(["google", "microsoft", "whatsapp"]);

interface Overrides {
  [integrationId: string]: Partial<Pick<Integration, "status" | "lastSyncAt" | "meta" | "warningExpiresInDays">>;
}

/**
 * Integrações (Fase 11, `/app/admin/integrations`, doc 05 §9.7). Grade
 * fiel aos 6 cartões do wireframe (`administracao-setup-v1.html`).
 * "Conectar" (Microsoft/Econodata, desconectadas de verdade no dataset) e
 * "Reconectar" (PreSales Compliance, "atenção" real via
 * `warningExpiresInDays`) implementam a interação "conectar integração
 * simulada"/"mostrar falha e reconectar" com um atraso simulado (mesmo
 * padrão do `setTimeout` de `MeetingProcessPage`, Fase 10) — sem endpoint
 * MSW novo, mutação só em estado local (mesmo padrão de
 * `OpportunitiesPage`/`ApprovalsPage`). Google/Microsoft/WhatsApp também
 * abrem sua página dedicada (as 3 rotas nomeadas do doc 05 §5); Receita
 * Federal/Econodata não têm rota própria — "Configurar" nelas é honesto
 * (toast) em vez de navegar para uma rota inexistente.
 */
export function AdminIntegrationsPage() {
  const data = useAdminData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [overrides, setOverrides] = useState<Overrides>({});
  const [connectingId, setConnectingId] = useState<string | null>(null);

  if (data.loading) {
    return (
      <AdminLayout active="integracoes" title="Integrações">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const integrations = data.integrations.map((integration) => ({ ...integration, ...overrides[integration.id] }));

  function simulateConnect(integration: Integration, successMeta: string) {
    setConnectingId(integration.id);
    window.setTimeout(() => {
      setOverrides((current) => ({
        ...current,
        [integration.id]: { status: "conectada", lastSyncAt: new Date().toISOString(), meta: successMeta, warningExpiresInDays: undefined },
      }));
      setConnectingId(null);
      showToast(`${integration.name} conectado. Sincronização iniciada.`);
    }, CONNECT_DELAY_MS);
  }

  return (
    <AdminLayout active="integracoes" title="Integrações" description="Conecte as ferramentas que sua equipe já usa.">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {integrations.map((integration) => (
          <IntegrationCard
            key={integration.id}
            integration={integration}
            connecting={connectingId === integration.id}
            onConfigure={() => {
              if (NAMED_ROUTE_PROVIDERS.has(integration.provider)) {
                navigate({ to: `/app/admin/integrations/${integration.provider}` });
              } else {
                showToast("Configuração detalhada fora do escopo deste protótipo.");
              }
            }}
            onConnect={() => simulateConnect(integration, "Conta conectada agora.")}
            onReconnect={() => simulateConnect(integration, integration.meta ?? "Reconectado agora.")}
          />
        ))}
      </div>
    </AdminLayout>
  );
}

function IntegrationCard({
  integration,
  connecting,
  onConfigure,
  onConnect,
  onReconnect,
}: {
  integration: Integration;
  connecting: boolean;
  onConfigure: () => void;
  onConnect: () => void;
  onReconnect: () => void;
}) {
  const badge = integrationBadge(integration);
  const status = integrationBadgeStatus(integration);

  return (
    <div data-testid={integration.id} className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-sans text-[13px] font-semibold text-text">{integration.name}</span>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <p className="font-sans text-xs text-text-muted">{integration.meta}</p>
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {status === "nao-configurada" ? (
          <Button variant="primary" disabled={connecting} onClick={onConnect}>
            {connecting ? "Conectando…" : "Conectar"}
          </Button>
        ) : status === "atencao" || status === "erro" ? (
          <Button variant="secondary" disabled={connecting} onClick={onReconnect}>
            {connecting ? "Reconectando…" : "Reconectar"}
          </Button>
        ) : (
          <Button variant="secondary" onClick={onConfigure}>
            Configurar
          </Button>
        )}
      </div>
    </div>
  );
}
