import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { OperacaoCard } from "./OperacaoCard.js";
import { FalhaDeCarga } from "./FalhaDeCarga.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { sanitizeHtml } from "../../shared/sanitizeHtml.js";
import {
  Button,
  DataPanel,
  DataPanelGrid,
  Field,
  Input,
  SectionCard,
  SkeletonStack,
} from "./ui.js";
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
import { OrganizationNameCard } from "./OrganizationNameCard.js";
import { formatUsd } from "../../shared/currency.js";

const SIGNATURE_PLACEHOLDERS = [
  "{{nome}}",
  "{{cargo}}",
  "{{telefone}}",
  "{{email}}",
  "{{empresa}}",
];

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
  const navigate = useNavigate();
  const { organization: shellOrganization, user: shellUser } = useShellData();
  const [platform, setPlatform] = useState<PlatformInstallationStatusDto | null | undefined>(
    undefined,
  );
  const [governance, setGovernance] = useState<AiGovernanceStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [testPrompt, setTestPrompt] = useState("Resuma em uma frase o que é o CMCRM.");
  const [testing, setTesting] = useState(false);
  const custoDoTeste = useCustoDeIa("teste-ia");
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const [organization, setOrganization] = useState<OrganizationDto | null>(null);
  const [signatureHtml, setSignatureHtml] = useState("");
  const [signatureSaving, setSignatureSaving] = useState(false);
  const [signatureFeedback, setSignatureFeedback] = useState<string | null>(null);
  /** Fase 8 do doc 19: ver `shared/mensagens.ts` — a tela parava de carregar sem dizer por quê. */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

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
  }, [tentativa]);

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
    empresa: organization?.name ?? shellOrganization?.name ?? "",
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
        err instanceof ApiError ? err.message : "Não foi possível completar o teste da IA.",
      );
    } finally {
      setTesting(false);
    }
  }

  if (loading) {
    return (
      <AdminLayout active="organizacao" title="Organização" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  if (erroDeCarregamento) {
    return (
      <AdminLayout active="organizacao" title="Organização" publishTitle>
        <FalhaDeCarga
          message={erroDeCarregamento}
          onRetry={() => {
            setErroDeCarregamento(null);
            setLoading(true);
            setTentativa((n) => n + 1);
          }}
        />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="organizacao"
      title="Organização"
      publishTitle
      description="O que é da sua organização. O que o CMSaaS mantém sobre a instalação fica em Subscrição."
    >
      {/*
        Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.3) — MIGRAÇÃO, não remoção.

        Os cards "Dados e branding" (nome, cidade/estado, logo) e "Assinatura e contrato" (plano,
        módulos, status da licença, último heartbeat) saíram daqui e foram para
        `/app/admin/subscription`. O motivo não é arrumação de tela: todos esses campos vêm
        ASSINADOS na licença do CMSaaS — são dado da INSTALAÇÃO, não do tenant, e estavam numa
        tela cujo título promete o contrário. Esta tela fica com o que é do tenant de verdade: a
        assinatura de e-mail padrão, abaixo.

        Este bloco existe para que a migração não vire sumiço: quem procurar plano ou contrato
        onde eles sempre estiveram encontra o endereço novo, em vez de uma tela que emagreceu sem
        explicação.
      */}
      <OperacaoCard organization={organization} podeAdministrar={shellUser?.role === "org_admin"} />

      <SectionCard bodyClassName="flex flex-col gap-2">
        <h4 className="flex items-center gap-1.5 font-sans text-xs font-semibold text-text">
          Dados do cliente, plano e contrato
        </h4>
        <p className="font-sans type-aux text-text-soft">
          Nome de exibição, cidade, logo, plano, módulos, vigência do contrato, status da licença e
          o último contato agora ficam em <strong>Administração → Subscrição</strong>, junto com a
          chave da API e o histórico de mensagens recebidas. São dados que o CMSaaS mantém sobre
          esta instalação — esta tela guarda o que é da sua organização.
        </p>
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => navigate({ to: "/app/admin/subscription" })}
          data-testid="ir-para-subscricao"
        >
          Abrir a Subscrição
        </Button>
        {platform?.block_mode ? (
          /*
            Única exceção ao "tudo migrou": um bloqueio ativo é consequência operacional imediata
            (o produto passa a recusar escrita), e esconder isso atrás de um clique seria fazer a
            tela mais arrumada às custas de quem precisa da informação AGORA.
          */
          <InlineError
            message={`Esta instalação está sob bloqueio do CMSaaS (${platform.block_mode}). Detalhes na Subscrição.`}
            variant="banner"
          />
        ) : null}
      </SectionCard>

      {organization ? (
        <OrganizationNameCard
          name={organization.name}
          canEdit={shellUser?.role === "org_admin"}
          onSaved={(name) => setOrganization((atual) => (atual ? { ...atual, name } : atual))}
        />
      ) : null}

      {governance ? (
        <SectionCard bodyClassName="flex flex-col gap-3">
          <h4 className="font-sans text-xs font-semibold text-text">Governança de IA (CMSaaS)</h4>
          {/* U-INT-09-cmcrm (QA F2, 08/11/2026, INT-008/INT-017): a IA gerenciada é BASE do
              produto para toda instalação (CMSaaS Fase 11) -- não é mais um add-on que possa
              estar desabilitado, e o selo/aviso condicional que havia aqui dizia o contrário
              enquanto o CMSaaS já roteava e faturava a chamada por trás do botão "desabilitado". */}
          {governance.billing_cycle ? (
            <>
              <DataPanelGrid count={2}>
                <DataPanel
                  label="Chamadas no ciclo"
                  value={String(governance.billing_cycle.cycle_call_count ?? 0)}
                />
                {/*
                  A linha "custo real (antes do markup)" saiu daqui: ela dividia o faturado pelo
                  `markup_percent` para reconstruir o custo bruto da plataforma. Custo bruto e
                  margem são dado do CMSaaS; o que a instalação vê é o valor faturado. O recorte
                  do backend nem manda mais `markup_percent`, então a conta não tem como voltar.
                */}
                <DataPanel
                  label="Valor faturado no ciclo"
                  value={formatUsd(governance.billing_cycle.cycle_billed_cost_usd)}
                />
              </DataPanelGrid>
            </>
          ) : (
            <p className="font-sans type-aux text-text-muted">
              Ainda não há consumo a cobrar: nenhuma chamada de IA foi feita.
            </p>
          )}

          <div className="formulario flex flex-col gap-2 border-t border-border pt-3">
            <Field label="Testar a IA" htmlFor="test-ai-prompt">
              <Input
                id="test-ai-prompt"
                type="text"
                value={testPrompt}
                onChange={(event) => setTestPrompt(event.target.value)}
              />
            </Field>
            <Button
              variant="secondary"
              className="self-start"
              disabled={testing || custoDoTeste.bloqueado}
              onClick={() => void handleTestAiProxy()}
            >
              {testing ? "Chamando…" : "Testar a IA"}
            </Button>
            <AvisoDeCustoDeIa custo={custoDoTeste} />
            {testError ? <InlineError message={testError} /> : null}
            {testResult ? (
              <p className="rounded-lg border border-border bg-neutral-50 p-2 font-sans type-aux text-text">
                {testResult}
              </p>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      <SectionCard bodyClassName="flex flex-col gap-3">
        <div>
          <h4 className="font-sans text-xs font-semibold text-text">Assinatura de e-mail padrão</h4>
          <p className="mt-1 font-sans type-aux text-text-soft">
            Aplicada automaticamente a todo e-mail novo, resposta e encaminhamento enviado pelo
            CMCRM — cada usuário recebe a própria versão, com os dados do próprio cadastro.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SIGNATURE_PLACEHOLDERS.map((token) => (
            <span key={token} className="rounded-lg bg-mist px-2 py-0.5 type-badge text-accent">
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

        <div className="rounded-lg border border-dashed border-border bg-neutral-50 p-3">
          <p className="mb-1.5 type-eyebrow text-text-muted">
            Pré-visualização — como {shellUser?.name ?? "você"} veria
          </p>
          {/* Fase 2 (doc 18 §2 item 7): nivelado ao padrão de `communications-shared.tsx` —
              todo HTML bruto passa por DOMPurify client-side antes de `dangerouslySetInnerHTML`,
              mesmo já sanitizado no servidor ao salvar (defesa em profundidade, não redundância). */}
          <div
            className="font-sans type-aux text-text-soft [&_a]:text-accent [&_a]:underline"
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
            <span className="font-sans type-aux text-text-soft">{signatureFeedback}</span>
          ) : null}
        </div>
      </SectionCard>
    </AdminLayout>
  );
}
