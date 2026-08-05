import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Badge, Button, Field, Input, SkeletonStack } from "design-system";
import type { Integration, IntegrationStatus, WhatsappNumber } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { formatSyncLabel, integrationBadge, integrationBadgeStatus } from "./format";
import { useAdminData } from "./useAdminData";

const RECONNECT_DELAY_MS = 1200;
const SAVE_CONFIG_DELAY_MS = 900;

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

      {provider === "whatsapp" ? (
        <>
          <WhatsappNumbersTable numbers={data.whatsappNumbers} users={data.users} />
          <WhatsappTechnicalConfigForm />
        </>
      ) : null}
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

function generateVerifyToken(): string {
  return Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
}

interface WhatsappTechnicalConfig {
  appId: string;
  appSecret: string;
  accessToken: string;
  verifyToken: string;
  signupConfigId: string;
}

const EMPTY_CONFIG: WhatsappTechnicalConfig = { appId: "", appSecret: "", accessToken: "", verifyToken: "", signupConfigId: "" };

/**
 * Configuração técnica do Meta App/WhatsApp Cloud API (Spike 7 do Gate E,
 * doc 09 §3, doc 06 §22). Guarda só em estado local do componente — este
 * protótipo (Fase 11) não tem backend real, então nada aqui é persistido
 * ou enviado pela rede; "Salvar" e "Iniciar Embedded Signup" são
 * simulados, mesmo padrão de `connect`/`reconnect` acima. O armazenamento
 * real de credenciais (cifrado, escopado por organização) só existe do
 * lado técnico do Spike 7, seguindo o mesmo contrato do `CredentialStore`
 * do Spike 5 (ADR 0005 §5) — nunca neste formulário de protótipo.
 */
function WhatsappTechnicalConfigForm() {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<WhatsappTechnicalConfig>(EMPTY_CONFIG);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const canSave = draft.appId.trim() !== "" && draft.appSecret.trim() !== "" && draft.accessToken.trim() !== "" && draft.verifyToken.trim() !== "";

  function update<K extends keyof WhatsappTechnicalConfig>(key: K, value: WhatsappTechnicalConfig[K]) {
    setSaved(false);
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function save() {
    setSaving(true);
    window.setTimeout(() => {
      setSaving(false);
      setSaved(true);
      showToast("Configuração técnica salva (simulada neste protótipo).");
    }, SAVE_CONFIG_DELAY_MS);
  }

  function startEmbeddedSignup() {
    if (draft.appId.trim() === "" || draft.signupConfigId.trim() === "") {
      showToast("Preencha App ID e Configuration ID antes de iniciar o Embedded Signup.");
      return;
    }
    showToast("Embedded Signup real acontece fora deste protótipo — ver Spike 7 técnico (doc 09 §3).");
  }

  return (
    <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-sans text-[13px] font-semibold text-text">Configuração técnica (Meta App)</span>
        {saved ? <Badge variant="success">Configurado</Badge> : <Badge variant="inactive">Não configurado</Badge>}
      </div>
      <p className="font-sans text-xs text-text-muted">
        Dados do Meta App/WhatsApp Business Account usados pelo Spike 7 técnico. Nada neste formulário é enviado pela rede ou
        persistido — é só o cadastro simulado deste protótipo.
      </p>

      <div className="flex flex-wrap gap-3">
        <Field label="App ID" htmlFor="wa-app-id">
          <Input id="wa-app-id" value={draft.appId} onChange={(event) => update("appId", event.target.value)} placeholder="Ex.: 1234567890123456" />
        </Field>
        <Field label="App Secret" htmlFor="wa-app-secret" help="Nunca reexibido após salvar.">
          <Input id="wa-app-secret" type="password" value={draft.appSecret} onChange={(event) => update("appSecret", event.target.value)} />
        </Field>
        <Field label="Token de acesso (System User, permanente)" htmlFor="wa-access-token" help="Escopos whatsapp_business_messaging + whatsapp_business_management.">
          <Input id="wa-access-token" type="password" value={draft.accessToken} onChange={(event) => update("accessToken", event.target.value)} />
        </Field>
        <Field label="Embedded Signup Configuration ID" htmlFor="wa-signup-config">
          <Input id="wa-signup-config" value={draft.signupConfigId} onChange={(event) => update("signupConfigId", event.target.value)} placeholder="Ex.: 987654321098765" />
        </Field>
        <Field label="Verify token do webhook" htmlFor="wa-verify-token">
          <div className="flex gap-1.5">
            <Input id="wa-verify-token" value={draft.verifyToken} onChange={(event) => update("verifyToken", event.target.value)} />
            <Button variant="secondary" onClick={() => update("verifyToken", generateVerifyToken())}>
              Gerar
            </Button>
          </div>
        </Field>
        <Field label="URL do webhook" htmlFor="wa-webhook-url" help="No Meta App Dashboard, cadastre esta URL com o verify token acima.">
          <Input id="wa-webhook-url" readOnly value="https://<seu-túnel-https>/api/integrations/whatsapp/webhook" />
        </Field>
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Button variant="secondary" onClick={startEmbeddedSignup}>
          Iniciar Embedded Signup
        </Button>
        <Button variant="primary" disabled={!canSave || saving} onClick={save}>
          {saving ? "Salvando…" : "Salvar configuração"}
        </Button>
      </div>
    </div>
  );
}
