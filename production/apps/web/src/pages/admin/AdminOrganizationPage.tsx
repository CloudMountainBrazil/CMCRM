import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { sanitizeHtml } from "../../shared/sanitizeHtml.js";
import { Badge, Button, SectionCard, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  getAiGovernanceStatus,
  runAiProxyTest,
  type AiGovernanceStatusDto,
} from "../../api/billing.js";
import {
  getMyOrganization,
  updateEmailSignatureTemplate,
  type OrganizationDto,
} from "../../api/organizations.js";
import {
  getPlatformOperationsStatus,
  type PlatformInstallationStatusDto,
} from "../../api/platform-operations.js";
import { resolveEmailSignatureTemplate } from "../../shared/emailSignature.js";
import { useShellData } from "../../shell/useSession.js";
import { RichTextEditor } from "../communications/RichTextEditor.js";
import { AdminLayout } from "./AdminLayout.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatUsd } from "../../shared/currency.js";

const SIGNATURE_PLACEHOLDERS = [
  "{{nome}}",
  "{{cargo}}",
  "{{telefone}}",
  "{{email}}",
  "{{empresa}}",
];

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="font-sans text-[11px] font-medium text-text-muted">{label}</label>
      <div className="rounded-ds border border-border bg-neutral-50 px-3 py-2 font-sans text-xs text-text-soft">
        {value}
      </div>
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
  return formatEventTimestamp(iso);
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
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc29 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function AdminOrganizationPage() {
  const { organization: shellOrganization, user: shellUser } = useShellData();
  const [platform, setPlatform] = useState<PlatformInstallationStatusDto | null | undefined>(
    undefined,
  );
  const [governance, setGovernance] = useState<AiGovernanceStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [testPrompt, setTestPrompt] = useState("Resuma em uma frase o que é o CMCRM.");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [organization, setOrganization] = useState<OrganizationDto | null>(null);
  const [signatureHtml, setSignatureHtml] = useState("");
  const [signatureSaving, setSignatureSaving] = useState(false);
  const [signatureFeedback, setSignatureFeedback] = useState<string | null>(null);
  /** Fase 8 do doc 19: ver `shared/mensagens.ts` — a tela parava de carregar sem dizer por quê. */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getPlatformOperationsStatus(), getAiGovernanceStatus(), getMyOrganization()])
      .then(([platformStatus, governanceStatus, org]) => {
        if (cancelled) return;
        setPlatform(platformStatus);
        setGovernance(governanceStatus);
        setOrganization(org);
        setSignatureHtml(org.emailSignatureTemplate ?? "");
      })
      .catch((erro: unknown) => {
        /*
         * Fase 8 do doc 19: havia `.finally` (que tirava o esqueleto) e não havia `.catch` —
         * então a tela saía do carregamento com `platform` em null e dizia "Nenhum heartbeat
         * real chegou ainda do CMSaaS", afirmando ausência de dado quando o que houve foi
         * ausência de resposta.
         */
        if (!cancelled)
          setErroDeCarregamento(mensagemDeCarregamento(erro, "os dados da organização"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSaveSignature() {
    setSignatureSaving(true);
    setSignatureFeedback(null);
    try {
      await updateEmailSignatureTemplate({ emailSignatureTemplate: signatureHtml });
      setSignatureFeedback("Modelo salvo.");
    } catch (err) {
      setSignatureFeedback(
        err instanceof ApiError ? err.message : "Não foi possível salvar o modelo.",
      );
    } finally {
      setSignatureSaving(false);
    }
  }

  const signaturePreview = resolveEmailSignatureTemplate(signatureHtml, {
    nome: shellUser?.name ?? "Seu nome",
    cargo: shellUser?.jobTitle ?? "(preencha o cargo em Minha conta)",
    telefone: shellUser?.phone ?? "(preencha o telefone em Minha conta)",
    email: shellUser?.email ?? "seu@email.com",
    empresa: shellOrganization?.name ?? organization?.name ?? "",
  });

  async function handleTestAiProxy() {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const result = await runAiProxyTest(testPrompt);
      setTestResult(result.text);
    } catch (err) {
      setTestError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível completar a chamada de IA governada.",
      );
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
    <AdminLayout
      active="organizacao"
      title="Dados e branding"
      description="Gerenciado pelo CMSaaS — dado real, somente leitura nesta tela."
    >
      {erroDeCarregamento ? (
        /*
         * Fase 8 do doc 19: sem este ramo, uma leitura que falhou caía no texto de baixo e a
         * tela afirmava que o CMSaaS nunca mandou heartbeat — que é exatamente o que ninguém
         * sabe quando a resposta não veio.
         */
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : !platform ? (
        <div className="rounded-ds border border-border bg-surface p-4 font-sans text-xs text-text-muted">
          Nenhum heartbeat real chegou ainda do CMSaaS (worker do Temporal ainda não rodou o ciclo,
          ou a instalação não está registrada) — sem dado fabricado aqui, esta seção fica vazia até
          o primeiro heartbeat real.
        </div>
      ) : (
        <>
          <SectionCard bodyClassName="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h4 className="font-sans text-[13px] font-semibold text-text">Dados e branding</h4>
              <Badge variant={platform.license_verified ? "success" : "danger"}>
                {platform.license_verified
                  ? "Licença verificada (Ed25519)"
                  : "Assinatura não verificada"}
              </Badge>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <ReadOnlyField label="Nome de exibição" value={platform.customer_name ?? "—"} />
              <ReadOnlyField
                label="Cidade / Estado"
                value={
                  [platform.customer_city, platform.customer_state].filter(Boolean).join(" / ") ||
                  "—"
                }
              />
            </div>
            {platform.customer_logo_base64 ? (
              <img
                src={platform.customer_logo_base64}
                alt="Logo da organização"
                className="h-12 w-auto self-start rounded-ds border border-border bg-white p-1"
              />
            ) : null}
          </SectionCard>

          <SectionCard bodyClassName="flex flex-col gap-2">
            <h4 className="flex items-center gap-1.5 font-sans text-[13px] font-semibold text-text">
              Assinatura e contrato
              <Badge variant="inactive">CMSaaS</Badge>
            </h4>
            <InfoRow name="Plano" value={platform.plan_name ?? "—"} />
            <InfoRow
              name="Módulos habilitados"
              value={platform.modules.length > 0 ? platform.modules.join(", ") : "—"}
            />
            <InfoRow
              name="Status da licença"
              value={
                platform.license_status === "active" ? "Ativa" : (platform.license_status ?? "—")
              }
            />
            <InfoRow
              name="Último heartbeat real"
              value={formatDateTimeBR(platform.last_heartbeat_at)}
            />
            {!platform.last_heartbeat_ok ? (
              <InfoRow
                name="Erro do último heartbeat"
                value={platform.last_heartbeat_error ?? "—"}
              />
            ) : null}
          </SectionCard>
        </>
      )}

      {governance ? (
        <SectionCard bodyClassName="flex flex-col gap-3">
          <h4 className="flex items-center gap-1.5 font-sans text-[13px] font-semibold text-text">
            Governança de IA (CMSaaS)
            <Badge variant={governance.ia_kb_enabled ? "success" : "inactive"}>
              {governance.ia_kb_enabled ? "Add-on ia_kb habilitado" : "Add-on ia_kb não habilitado"}
            </Badge>
          </h4>
          {governance.billing_cycle ? (
            <>
              <InfoRow
                name="Chamadas no ciclo"
                value={String(governance.billing_cycle.cycle_call_count ?? 0)}
              />
              {/*
                A linha "custo real (antes do markup)" saiu daqui: ela dividia o faturado pelo
                `markup_percent` para reconstruir o custo bruto da plataforma. Custo bruto e
                margem são dado do CMSaaS; o que a instalação vê é o valor faturado. O recorte
                do backend nem manda mais `markup_percent`, então a conta não tem como voltar.
              */}
              <InfoRow
                name="Valor faturado no ciclo"
                value={formatUsd(governance.billing_cycle.cycle_billed_cost_usd)}
              />
            </>
          ) : (
            <p className="font-sans text-[12px] text-text-muted">
              Nenhum ciclo de billing real ainda — nenhuma chamada de IA governada foi feita.
            </p>
          )}

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <label className="flex flex-col gap-1.5">
              <span className="font-sans text-xs font-medium text-text">
                Testar chamada de IA governada
              </span>
              <input
                type="text"
                value={testPrompt}
                onChange={(event) => setTestPrompt(event.target.value)}
                className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
              />
            </label>
            <Button
              variant="secondary"
              className="self-start"
              disabled={testing || !governance.ia_kb_enabled}
              onClick={() => void handleTestAiProxy()}
            >
              {testing ? "Chamando…" : "Testar chamada de IA governada"}
            </Button>
            {testError ? <InlineError message={testError} /> : null}
            {testResult ? (
              <p className="rounded-ds border border-border bg-neutral-50 p-2 font-sans text-[12px] text-text">
                {testResult}
              </p>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      <SectionCard bodyClassName="flex flex-col gap-3">
        <div>
          <h4 className="font-sans text-[13px] font-semibold text-text">
            Assinatura de e-mail padrão
          </h4>
          <p className="mt-1 font-sans text-[12px] text-text-soft">
            Aplicada automaticamente a todo e-mail novo, resposta e encaminhamento enviado pelo
            CMCRM — cada usuário recebe a própria versão, com os dados do próprio cadastro.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SIGNATURE_PLACEHOLDERS.map((token) => (
            <span
              key={token}
              className="rounded-ds bg-mist px-2 py-0.5 font-mono text-[11px] font-semibold text-accent"
            >
              {token}
            </span>
          ))}
        </div>

        <RichTextEditor
          key={organization?.id ?? "loading"}
          initialHtml={organization?.emailSignatureTemplate ?? undefined}
          onChangeHtml={setSignatureHtml}
          ariaLabel="Modelo de assinatura de e-mail"
        />

        <div className="rounded-ds border border-dashed border-border bg-neutral-50 p-3">
          <p className="mb-1.5 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
            Pré-visualização — como {shellUser?.name ?? "você"} veria
          </p>
          {/* Fase 2 (doc 18 §2 item 7): nivelado ao padrão de `communications-shared.tsx` —
              todo HTML bruto passa por DOMPurify client-side antes de `dangerouslySetInnerHTML`,
              mesmo já sanitizado no servidor ao salvar (defesa em profundidade, não redundância). */}
          <div
            className="font-sans text-[12px] text-text-soft [&_a]:text-accent [&_a]:underline"
            dangerouslySetInnerHTML={{
              __html: sanitizeHtml(
                signaturePreview || '<span class="text-text-muted">(modelo vazio)</span>',
              ),
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            disabled={signatureSaving}
            onClick={() => void handleSaveSignature()}
            data-testid="save-email-signature"
          >
            {signatureSaving ? "Salvando…" : "Salvar modelo"}
          </Button>
          {signatureFeedback ? (
            <span className="font-sans text-[12px] text-text-soft">{signatureFeedback}</span>
          ) : null}
        </div>
      </SectionCard>
    </AdminLayout>
  );
}
