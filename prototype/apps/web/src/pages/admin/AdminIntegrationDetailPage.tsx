import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Badge, Button, SkeletonStack } from "design-system";
import type { Integration, IntegrationStatus, WhatsappNumber } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { formatSyncLabel, integrationBadge, integrationBadgeStatus } from "./format";
import { useAdminData } from "./useAdminData";

const RECONNECT_DELAY_MS = 1200;

export type IntegrationProvider = "google" | "microsoft" | "whatsapp";

const PROVIDER_ID: Record<IntegrationProvider, string> = {
  google: "integration-google",
  microsoft: "integration-microsoft",
  whatsapp: "integration-whatsapp",
};

const IMPACT_MESSAGE: Record<IntegrationProvider, string> = {
  google: "Você não vai receber novos e-mails, eventos de agenda nem contatos sincronizados desta conta até reconectar. Reuniões e comunicações já registradas continuam disponíveis normalmente.",
  microsoft: "O CMCRM não consegue mais ler ou enviar e-mails e eventos de agenda desta conta até reconectar.",
  whatsapp: "Novas mensagens de WhatsApp deste número deixam de chegar ao CMCRM até reconectar. Conversas já registradas continuam disponíveis.",
};

function readIntegrationErrorFlag(): boolean {
  return new URLSearchParams(window.location.search).get("integrationError") === "1";
}

function clearIntegrationErrorFlag() {
  const url = new URL(window.location.href);
  url.searchParams.delete("integrationError");
  window.history.replaceState(window.history.state, "", url);
}

/**
 * Página dedicada de integração (Fase 11, `/app/admin/integrations/
 * {google,microsoft,whatsapp}`, as 3 únicas rotas de detalhe exigidas pelo
 * doc 05 §5). Nenhuma integração do dataset começa em "erro" (nenhum
 * cartão do wireframe mostra esse badge) — o Roteiro F (doc 05 §10: "abrir
 * integração com erro → entender impacto → reconectar → observar
 * retomada") usa `?integrationError=1` sobre esta rota (mesma disciplina
 * de `?processError=1`, Fase 10, item 51) para forçar o estado "erro" só
 * nesta página; "Reconectar" limpa o parâmetro e transiciona para
 * "conectada" de verdade via estado local, com um atraso simulado (mesmo
 * padrão do `setTimeout` de `MeetingProcessPage`).
 */
export function AdminIntegrationDetailPage({ provider }: { provider: IntegrationProvider }) {
  const data = useAdminData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [forcedError, setForcedError] = useState(readIntegrationErrorFlag);
  const [reconnecting, setReconnecting] = useState(false);
  const [override, setOverride] = useState<Partial<Pick<Integration, "status" | "lastSyncAt" | "warningExpiresInDays">> | null>(null);

  if (data.loading) {
    return (
      <AdminLayout active="integracoes" title="Integração">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const base = data.integrations.find((integration) => integration.id === PROVIDER_ID[provider]);
  if (!base) {
    return (
      <AdminLayout active="integracoes" title="Integração">
        <p className="font-sans text-xs text-text-muted">Integração não encontrada.</p>
      </AdminLayout>
    );
  }

  const integrationName = base.name;
  const integration: Integration = forcedError
    ? { ...base, status: "erro" as IntegrationStatus, warningExpiresInDays: undefined }
    : { ...base, ...override };
  const badge = integrationBadge(integration);
  const status = integrationBadgeStatus(integration);

  function reconnect() {
    setReconnecting(true);
    window.setTimeout(() => {
      clearIntegrationErrorFlag();
      setForcedError(false);
      setReconnecting(false);
      setOverride({ status: "conectada", lastSyncAt: new Date().toISOString(), warningExpiresInDays: undefined });
      showToast(`${integrationName} reconectado. Sincronização retomada.`);
    }, RECONNECT_DELAY_MS);
  }

  function connect() {
    setReconnecting(true);
    window.setTimeout(() => {
      setReconnecting(false);
      setOverride({ status: "conectada", lastSyncAt: new Date().toISOString() });
      showToast(`${integrationName} conectado. Sincronização iniciada.`);
    }, RECONNECT_DELAY_MS);
  }

  return (
    <AdminLayout
      active="integracoes"
      title={base.name}
      actions={
        <Button variant="ghost" onClick={() => navigate({ to: "/app/admin/integrations" })}>
          ← Voltar a Integrações
        </Button>
      }
    >
      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <Badge variant={badge.variant}>{badge.label}</Badge>
          <span className="font-sans text-[11px] text-text-muted">{formatSyncLabel(integration.lastSyncAt)}</span>
        </div>

        {status === "erro" ? (
          <div className="flex flex-col gap-2 rounded-ds border border-danger bg-danger-bg px-4 py-3">
            <p className="font-sans text-xs text-danger">{IMPACT_MESSAGE[provider]}</p>
            <div className="flex justify-end">
              <Button variant="secondary" disabled={reconnecting} onClick={reconnect}>
                {reconnecting ? "Reconectando…" : "Reconectar"}
              </Button>
            </div>
          </div>
        ) : status === "nao-configurada" ? (
          <div className="flex justify-end">
            <Button variant="primary" disabled={reconnecting} onClick={connect}>
              {reconnecting ? "Conectando…" : "Conectar"}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => showToast(`${integrationName} sincronizado.`)}>
              Sincronizar
            </Button>
            <Button variant="secondary" onClick={() => setOverride({ status: "desconectada", lastSyncAt: undefined })}>
              Desconectar
            </Button>
          </div>
        )}
      </div>

      {provider === "whatsapp" ? <WhatsappNumbersTable numbers={data.whatsappNumbers} users={data.users} /> : null}
    </AdminLayout>
  );
}

function WhatsappNumbersTable({ numbers, users }: { numbers: WhatsappNumber[]; users: { id: string; name: string }[] }) {
  const { showToast } = useToast();
  return (
    <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
      <p className="font-sans text-xs text-text-muted">
        Modelo híbrido: número de equipe para novos contatos + número pessoal por vendedor para contas em carteira.
      </p>
      <div className="overflow-x-auto rounded-ds border border-border">
        <table className="w-full border-collapse font-sans text-xs">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase text-text-muted">
              <th className="px-3 py-2">Número</th>
              <th className="px-3 py-2">Tipo</th>
              <th className="px-3 py-2">Responsável</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {numbers.map((number) => (
              <tr key={number.id} className="border-b border-border last:border-b-0">
                <td className="px-3 py-2 font-medium text-text">{number.phoneMasked}</td>
                <td className="px-3 py-2">
                  <Badge variant="inactive">{number.kind === "equipe" ? "Equipe" : "Pessoal"}</Badge>
                </td>
                <td className="px-3 py-2 text-text-muted">
                  {number.teamLabel ?? users.find((user) => user.id === number.ownerUserId)?.name ?? "—"}
                </td>
                <td className="px-3 py-2">
                  <Badge variant={number.status === "conectada" ? "success" : "inactive"}>
                    {number.status === "conectada" ? "Saudável" : "Não configurado"}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="primary" onClick={() => showToast("Gerenciamento de números fora do escopo desta fase do protótipo.")}>
          + Número pessoal
        </Button>
        <Button variant="secondary" onClick={() => showToast("Gerenciamento de números fora do escopo desta fase do protótipo.")}>
          Configurar número de equipe
        </Button>
      </div>
    </div>
  );
}
