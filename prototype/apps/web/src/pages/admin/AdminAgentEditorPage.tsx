import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Badge, Button, Checkbox, Select, SidePanel, SkeletonStack, Tabs } from "design-system";
import type { AgentAutonomyMode, AgentDetail, AgentDryRunResult, AgentVersion } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { formatCurrencyBRLPrecise, formatDateBR } from "./format";
import { useAdminData } from "./useAdminData";

const DRY_RUN_DELAY_MS = 1300;

/*
 * Resultado do dry-run simulado (doc 05 §9.7 "executar dry-run", Roteiro E
 * passo 4/5) — canned result fixo, mesmo padrão de mecanismo local dos
 * `setTimeout` de reconexão/processamento já usados em
 * `AdminIntegrationDetailPage`/`MeetingProcessPage`: não é dado de cenário
 * (não varia por cenário/empresa selecionada), é a simulação de uma
 * execução real do agente, reproduzida fielmente do wireframe
 * (`administracao-setup-v1.html`, seção `agente-editor` aba "Teste").
 */
const DRY_RUN_RESULT: AgentDryRunResult = {
  steps: [
    { label: "1. Contexto carregado", durationLabel: "120 ms" },
    { label: "2. Empresa encontrada", durationLabel: "45 ms" },
    { label: "3. Conhecimento consultado", durationLabel: "310 ms" },
    { label: "4. Rascunho criado", durationLabel: "1,2 s" },
  ],
  draftPreview: "Olá Carlos, confirmamos o novo cronograma com +15 dias...",
  tokens: 2140,
  costBRL: 0.08,
};

const AUTONOMY_OPTIONS: { value: AgentAutonomyMode; label: string }[] = [
  { value: "aprovacao-previa", label: "Aprovação antes do envio" },
  { value: "automatica-reversivel", label: "Automática, reversível" },
];

const VERSION_STATUS_BADGE = {
  rascunho: { label: "Rascunho", variant: "warning" as const },
  publicada: { label: "Publicada", variant: "success" as const },
  arquivada: { label: "Arquivada", variant: "inactive" as const },
};

/**
 * Editor do agente "Comunicação" (Fase 12, `/app/admin/ai/agents/
 * communication`, wireframe `administracao-setup-v1.html` seção
 * `agente-editor`, Roteiro E do doc 05 §10). Rota nomeada pinada a este
 * agente real (v7 publicada + v8 rascunho), mesmo padrão de rota de
 * detalhe da Fase 10/11 (`AdminIntegrationDetailPage`). Implementa as 6
 * interações restantes do doc 05 §9.7: abrir agente (navegação a partir de
 * `AdminAIAgentsPage`), alterar tool (aba Ferramentas), executar dry-run e
 * ver trace (aba Teste), publicar e ver versão (aba Versões); "alterar
 * autonomia" fica na aba Autonomia.
 */
export function AdminAgentEditorPage() {
  const data = useAdminData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [detail, setDetail] = useState<AgentDetail | null>(null);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<AgentDryRunResult | null>(null);
  const [testMessage, setTestMessage] = useState("");
  const [selectedVersion, setSelectedVersion] = useState<AgentVersion | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/agents/communication")
      .then((response) => response.json() as Promise<AgentDetail>)
      .then((json) => {
        if (!cancelled) setDetail(json);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (data.loading || !detail) {
    return (
      <AdminLayout active="agentes" title="Comunicação">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const agent = data.agents.find((candidate) => candidate.id === detail.agentId);
  const currentUserName = data.users.find((user) => user.id === data.session?.currentUserId)?.name ?? "Você";
  const draftVersion = detail.versions.find((version) => version.status === "rascunho");
  const publishedVersion = detail.versions.find((version) => version.status === "publicada");
  const headerSubtitle = draftVersion
    ? `versão em rascunho ${draftVersion.version}`
    : publishedVersion
      ? `versão publicada ${publishedVersion.version}`
      : "";

  function toggleTool(name: string) {
    setDetail((current) => {
      if (!current) return current;
      const tool = current.tools.find((candidate) => candidate.name === name);
      const nextEnabled = !tool?.enabled;
      showToast(`Ferramenta "${name}" ${nextEnabled ? "habilitada" : "desabilitada"}.`);
      return { ...current, tools: current.tools.map((candidate) => (candidate.name === name ? { ...candidate, enabled: nextEnabled } : candidate)) };
    });
  }

  function changeAutonomy(name: string, mode: AgentAutonomyMode) {
    setDetail((current) => {
      if (!current) return current;
      return { ...current, autonomy: current.autonomy.map((rule) => (rule.name === name ? { ...rule, mode } : rule)) };
    });
    showToast(`Autonomia de "${name}" atualizada.`);
  }

  function runDryRun() {
    setDryRunning(true);
    setDryRunResult(null);
    window.setTimeout(() => {
      setDryRunning(false);
      setDryRunResult(DRY_RUN_RESULT);
    }, DRY_RUN_DELAY_MS);
  }

  function publish() {
    if (!draftVersion) return;
    const publishedAt = new Date().toISOString();
    setDetail((current) => {
      if (!current) return current;
      return {
        ...current,
        versions: current.versions.map((version) => {
          if (version.version === draftVersion.version) {
            return { ...version, status: "publicada", publishedBy: currentUserName, publishedAt };
          }
          if (version.status === "publicada") {
            return { ...version, status: "arquivada" };
          }
          return version;
        }),
      };
    });
    showToast(`Comunicação ${draftVersion.version} publicada.`);
  }

  return (
    <AdminLayout
      active="agentes"
      title={`${agent?.name ?? "Comunicação"} · ${headerSubtitle}`}
      actions={
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => navigate({ to: "/app/admin/ai/agents" })}>
            ← Voltar a Agentes
          </Button>
          <Button variant="primary" disabled={!draftVersion} onClick={publish}>
            {draftVersion ? "Publicar" : "Publicada"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3.5">
        <Tabs
          ariaLabel="Configuração do agente"
          items={[
            {
              value: "identidade",
              label: "Identidade",
              content: (
                <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
                  <KeyValueRow label="Nome" value={agent?.name ?? "—"} />
                  <KeyValueRow label="Função" value={detail.role} />
                  <KeyValueRow label="Instruções" value={detail.instructions} />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <KeyValueRow label="Modelo" value={detail.model} />
                    <KeyValueRow label="Credencial" value={detail.credential} />
                  </div>
                </div>
              ),
            },
            {
              value: "ferramentas",
              label: "Ferramentas",
              content: (
                <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
                  {detail.tools.map((tool) => (
                    <div key={tool.name} className="flex items-center justify-between gap-3 border-b border-border pb-2.5 last:border-b-0 last:pb-0">
                      <span className="font-sans text-xs font-medium text-text">{tool.name}</span>
                      <span className={`flex-1 font-sans text-[11px] ${tool.riskLabel.includes("Alto risco") ? "text-danger" : "text-text-muted"}`}>
                        {tool.riskLabel}
                      </span>
                      <Checkbox
                        id={`tool-${tool.name.toLowerCase().replace(/\s+/g, "-")}`}
                        checked={tool.enabled}
                        onChange={() => toggleTool(tool.name)}
                        aria-label={`Habilitar ${tool.name}`}
                      />
                    </div>
                  ))}
                  <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
                    <KeyValueRow label="Orçamento por execução" value={formatCurrencyBRLPrecise(detail.budgetPerRunBRL)} />
                    <KeyValueRow label="Máximo de etapas" value={String(detail.maxSteps)} />
                  </div>
                </div>
              ),
            },
            {
              value: "conhecimento",
              label: "Conhecimento",
              content: (
                <div className="flex flex-col gap-2.5 rounded-ds border border-border bg-surface p-4">
                  {detail.knowledge.map((item) => (
                    <div key={item.name} className="flex items-center justify-between gap-3 border-b border-border pb-2.5 last:border-b-0 last:pb-0">
                      <span className="font-sans text-xs font-medium text-text">{item.name}</span>
                      <Badge variant={item.active ? "success" : "inactive"}>{item.active ? "Ativo" : "Inativo"}</Badge>
                    </div>
                  ))}
                </div>
              ),
            },
            {
              value: "autonomia",
              label: "Autonomia",
              content: (
                <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
                  {detail.autonomy.map((rule) => (
                    <div key={rule.name} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5 last:border-b-0 last:pb-0">
                      <span className="font-sans text-xs font-medium text-text">{rule.name}</span>
                      <Select
                        value={rule.mode}
                        onValueChange={(value) => changeAutonomy(rule.name, value as AgentAutonomyMode)}
                        options={AUTONOMY_OPTIONS}
                        aria-label={`Autonomia de ${rule.name}`}
                      />
                    </div>
                  ))}
                </div>
              ),
            },
            {
              value: "teste",
              label: "Teste",
              content: (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
                    <KeyValueRow label="Canal" value="E-mail" />
                    <KeyValueRow label="Registro" value="Atlas Engenharia" />
                    <label className="flex flex-col gap-1">
                      <span className="font-sans text-[11px] font-medium text-text-muted">Mensagem</span>
                      <input
                        type="text"
                        value={testMessage}
                        onChange={(event) => setTestMessage(event.target.value)}
                        placeholder="Cole uma mensagem de teste"
                        className="h-8 rounded-md border border-border bg-neutral-50 px-2.5 font-sans text-xs text-text"
                      />
                    </label>
                    <div className="flex justify-end">
                      <Button variant="primary" disabled={dryRunning} onClick={runDryRun}>
                        {dryRunning ? "Executando…" : "Executar teste"}
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
                    <h4 className="font-sans text-[11px] font-semibold uppercase text-text-muted">Trace</h4>
                    {dryRunning ? <SkeletonStack /> : null}
                    {dryRunResult ? (
                      <>
                        {dryRunResult.steps.map((step) => (
                          <div key={step.label} className="flex items-center justify-between gap-2 font-sans text-xs text-text">
                            <span>{step.label}</span>
                            <span className="text-text-muted">{step.durationLabel}</span>
                          </div>
                        ))}
                        <p className="mt-1 font-sans text-xs italic text-text-soft">&ldquo;{dryRunResult.draftPreview}&rdquo;</p>
                        <div className="flex items-center justify-between gap-2 border-t border-border pt-2 font-sans text-xs text-text">
                          <span>Tokens</span>
                          <span className="text-text-muted">
                            {dryRunResult.tokens.toLocaleString("pt-BR")} · {formatCurrencyBRLPrecise(dryRunResult.costBRL)}
                          </span>
                        </div>
                      </>
                    ) : !dryRunning ? (
                      <p className="font-sans text-xs text-text-muted">Execute um teste para ver o trace da execução.</p>
                    ) : null}
                  </div>
                </div>
              ),
            },
            {
              value: "versoes",
              label: "Versões",
              content: (
                <div className="overflow-x-auto rounded-ds border border-border">
                  <table className="w-full border-collapse font-sans text-xs">
                    <thead>
                      <tr className="border-b border-border text-left text-[11px] uppercase text-text-muted">
                        <th className="px-3 py-2">Versão</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Publicado por</th>
                        <th className="px-3 py-2">Data</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.versions.map((version) => {
                        const badge = VERSION_STATUS_BADGE[version.status];
                        return (
                          <tr
                            key={version.version}
                            onClick={() => setSelectedVersion(version)}
                            className="cursor-pointer border-b border-border last:border-b-0 hover:bg-neutral-100"
                          >
                            <td className="px-3 py-2 font-medium text-text">{version.version}</td>
                            <td className="px-3 py-2">
                              <Badge variant={badge.variant}>{badge.label}</Badge>
                            </td>
                            <td className="px-3 py-2 text-text-muted">{version.publishedBy ?? "—"}</td>
                            <td className="px-3 py-2 text-text-muted">{version.publishedAt ? formatDateBR(version.publishedAt) : "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ),
            },
          ]}
        />
      </div>

      <SidePanel.Overlay
        open={selectedVersion !== null}
        onOpenChange={(open) => !open && setSelectedVersion(null)}
        title={selectedVersion ? `Comunicação ${selectedVersion.version}` : ""}
        subtitle={selectedVersion ? VERSION_STATUS_BADGE[selectedVersion.status].label : undefined}
      >
        {selectedVersion ? (
          <SidePanel.Section>
            <SidePanel.KeyValue label="Publicado por" value={selectedVersion.publishedBy ?? "—"} />
            <SidePanel.KeyValue label="Data" value={selectedVersion.publishedAt ? formatDateBR(selectedVersion.publishedAt) : "—"} />
            <SidePanel.KeyValue label="Modelo" value={detail.model} />
          </SidePanel.Section>
        ) : null}
      </SidePanel.Overlay>
    </AdminLayout>
  );
}

function KeyValueRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-sans text-[11px] font-medium text-text-muted">{label}</span>
      <span className="font-sans text-xs text-text">{value}</span>
    </div>
  );
}
