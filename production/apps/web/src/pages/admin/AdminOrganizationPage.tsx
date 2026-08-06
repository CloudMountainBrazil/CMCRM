import { useEffect, useState } from "react";
import { Badge, Button, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import { getAiGovernanceStatus, runAiProxyTest, type AiGovernanceStatusDto } from "../../api/billing.js";
import { getPlatformOperationsStatus, type PlatformInstallationStatusDto } from "../../api/platform-operations.js";
import { AdminLayout } from "./AdminLayout.js";

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="font-sans text-[11px] font-medium text-text-muted">{label}</label>
      <div className="rounded-ds border border-border bg-neutral-50 px-3 py-2 font-sans text-xs text-text-soft">{value}</div>
    </div>
  );
}

function InfoRow({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border py-2 font-sans text-xs last:border-b-0">
      <span className="text-text-muted">{name}</span>
      <span className="font-medium text-text">{value}</span>
    </div>
  );
}

function formatDateTimeBR(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR");
}

/**
 * `/app/admin/organization` — Fase 12 (doc 10 §3, ADR 0011 §6): evolução real de "Dados e
 * branding"/"Assinatura e contrato" — a decisão original do doc 07 §2.17 ("dado real vindo
 * do CMSaaS, mesmo padrão do PreSales") finalmente fica real aqui; a Fase 1 tinha ligado
 * provisoriamente à tabela `organizations` local (única fonte disponível até esta fase
 * registrar a instalação real no CMSaaS — ver `GET /organizations/me`, ainda usado só como
 * indicação técnica interna, não mais mostrado nesta tela). Fonte real agora: `GET
 * /platform-operations/status`, cache do heartbeat verificado (Ed25519) contra
 * `saasmanager-01`. Ganhou também "Governança de IA (CMSaaS)" (módulo `billing`) — módulos
 * habilitados, ciclo de billing real, e um botão real para provar a chamada de IA governada
 * ponta a ponta.
 */
export function AdminOrganizationPage() {
  const [platform, setPlatform] = useState<PlatformInstallationStatusDto | null | undefined>(undefined);
  const [governance, setGovernance] = useState<AiGovernanceStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [testPrompt, setTestPrompt] = useState("Resuma em uma frase o que é o CMCRM.");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getPlatformOperationsStatus(), getAiGovernanceStatus()])
      .then(([platformStatus, governanceStatus]) => {
        if (cancelled) return;
        setPlatform(platformStatus);
        setGovernance(governanceStatus);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleTestAiProxy() {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const result = await runAiProxyTest(testPrompt);
      setTestResult(result.text);
    } catch (err) {
      setTestError(err instanceof ApiError ? err.message : "Não foi possível completar a chamada de IA governada.");
    } finally {
      setTesting(false);
    }
  }

  if (loading) {
    return (
      <AdminLayout active="organizacao" title="Dados e branding">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout active="organizacao" title="Dados e branding" description="Gerenciado pelo CMSaaS — dado real, somente leitura nesta tela.">
      {!platform ? (
        <div className="rounded-ds border border-border bg-surface p-4 font-sans text-xs text-text-muted">
          Nenhum heartbeat real chegou ainda do CMSaaS (worker do Temporal ainda não rodou o ciclo, ou a instalação não está registrada) — sem dado fabricado aqui, esta seção fica vazia até o primeiro heartbeat real.
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">Dados e branding</h4>
              <Badge variant={platform.license_verified ? "success" : "danger"}>{platform.license_verified ? "Licença verificada (Ed25519)" : "Assinatura não verificada"}</Badge>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <ReadOnlyField label="Nome de exibição" value={platform.customer_name ?? "—"} />
              <ReadOnlyField label="Cidade / Estado" value={[platform.customer_city, platform.customer_state].filter(Boolean).join(" / ") || "—"} />
            </div>
            {platform.customer_logo_base64 ? (
              <img src={platform.customer_logo_base64} alt="Logo da organização" className="h-12 w-auto self-start rounded-ds border border-border bg-white p-1" />
            ) : null}
          </div>

          <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
            <h4 className="flex items-center gap-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
              Assinatura e contrato
              <Badge variant="inactive">CMSaaS</Badge>
            </h4>
            <InfoRow name="Plano" value={platform.plan_name ?? "—"} />
            <InfoRow name="Módulos habilitados" value={platform.modules.length > 0 ? platform.modules.join(", ") : "—"} />
            <InfoRow name="Status da licença" value={platform.license_status === "active" ? "Ativa" : (platform.license_status ?? "—")} />
            <InfoRow name="Último heartbeat real" value={formatDateTimeBR(platform.last_heartbeat_at)} />
            {!platform.last_heartbeat_ok ? <InfoRow name="Erro do último heartbeat" value={platform.last_heartbeat_error ?? "—"} /> : null}
          </div>
        </>
      )}

      {governance ? (
        <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
          <h4 className="flex items-center gap-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
            Governança de IA (CMSaaS)
            <Badge variant={governance.ia_kb_enabled ? "success" : "inactive"}>{governance.ia_kb_enabled ? "Add-on ia_kb habilitado" : "Add-on ia_kb não habilitado"}</Badge>
          </h4>
          {governance.billing_cycle ? (
            <>
              <InfoRow name="Chamadas no ciclo" value={String(governance.billing_cycle.cycle_call_count)} />
              <InfoRow
                name="Custo real (antes do markup)"
                value={`US$ ${(Number(governance.billing_cycle.cycle_billed_cost_usd) / (1 + Number(governance.billing_cycle.markup_percent) / 100)).toFixed(4)}`}
              />
              <InfoRow name="Custo bilhetado (com markup)" value={`US$ ${Number(governance.billing_cycle.cycle_billed_cost_usd).toFixed(4)}`} />
            </>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">Nenhum ciclo de billing real ainda — nenhuma chamada de IA governada foi feita.</p>
          )}

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <label className="flex flex-col gap-1.5">
              <span className="font-sans text-xs font-medium text-text">Testar chamada de IA governada</span>
              <input
                type="text"
                value={testPrompt}
                onChange={(event) => setTestPrompt(event.target.value)}
                className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
              />
            </label>
            <Button variant="secondary" className="self-start" disabled={testing || !governance.ia_kb_enabled} onClick={() => void handleTestAiProxy()}>
              {testing ? "Chamando…" : "Testar chamada de IA governada"}
            </Button>
            {testError ? <p className="font-sans text-[12px] text-danger">{testError}</p> : null}
            {testResult ? <p className="rounded-ds border border-border bg-neutral-50 p-2 font-sans text-[12px] text-text">{testResult}</p> : null}
          </div>
        </div>
      ) : null}
    </AdminLayout>
  );
}
