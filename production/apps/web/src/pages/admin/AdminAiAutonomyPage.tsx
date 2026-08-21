import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, SectionCard, SkeletonStack } from "design-system";
import {
  getOrgAiSettings,
  listAgents,
  updateAgentSettings,
  updateOrgAiSettings,
  type AgentDto,
  type AutonomyLevel,
  type OrgAiSettingsDto,
} from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";
import { AutonomyMeasurement } from "./AutonomyMeasurement.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

const AUTONOMY_OPTIONS: { value: AutonomyLevel; label: string }[] = [
  { value: "automatico_informativo", label: "Automático (informativo)" },
  { value: "pacote_aprovacao", label: "Pacote de aprovação" },
  { value: "aprovacao_antes_envio", label: "Aprovação antes do envio" },
  { value: "sempre_humana", label: "Sempre humana" },
  { value: "n5_opcional", label: "N5 opcional" },
];

/**
 * `/app/admin/ai/autonomy` (Fase 10, doc 10 §3) — era `StubPage`. N0 real (doc 01 §11.1:
 * "IA desativada") é o toggle mestre de `organizations.ai_enabled` — desligar aqui e a
 * organização inteira passa a operar sem nenhum provedor de IA configurado (doc 00 §5 regra
 * 9, testado no e2e desta fase). Por agente: habilitar/desabilitar + nível de autonomia
 * (baseline do doc 01 §11.2, editável — "restrições corporativas prevalecem sobre
 * preferências pessoais", doc 01 §11.3). Só o Administrador da Organização edita.
 */
export function AdminAiAutonomyPage() {
  const [savingKey, setSavingKey] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` com `generation` manual para
   * `useAsyncData` — busca `org`+`agents` em paralelo. `org` continua em `useState` própria
   * (sincronizada do hook durante o render, mesmo padrão de `AccountIntelligencePanel`)
   * porque `handleToggleAiEnabled` precisa gravar o resultado do PATCH direto, sem esperar
   * um novo fetch. `agents` não precisa disso — todo handler que muda um agente já chama
   * `refetch()`.
   */
  const settingsQuery = useAsyncData<{ org: OrgAiSettingsDto; agents: AgentDto[] }>(async () => {
    try {
      const [orgSettings, agentList] = await Promise.all([getOrgAiSettings(), listAgents()]);
      return { org: orgSettings, agents: agentList };
    } catch (err) {
      throw new Error(mensagemDeCarregamento(err, "a autonomia de IA"), { cause: err });
    }
  }, []);
  const agents = settingsQuery.data?.agents ?? [];
  const loading = settingsQuery.loading;
  const [org, setOrg] = useState<OrgAiSettingsDto | null>(null);
  const [prevSettingsData, setPrevSettingsData] = useState(settingsQuery.data);
  if (settingsQuery.data !== prevSettingsData) {
    setPrevSettingsData(settingsQuery.data);
    setOrg(settingsQuery.data?.org ?? null);
  }
  const [error, setError] = useState<string | null>(null);
  const [prevSettingsQueryError, setPrevSettingsQueryError] = useState(settingsQuery.error);
  if (settingsQuery.error !== prevSettingsQueryError) {
    setPrevSettingsQueryError(settingsQuery.error);
    setError(settingsQuery.error?.message ?? null);
  }

  async function handleToggleAiEnabled() {
    if (!org) return;
    try {
      const updated = await updateOrgAiSettings({ aiEnabled: !org.aiEnabled });
      setOrg(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar.");
    }
  }

  async function handleAgentToggle(agent: AgentDto) {
    setSavingKey(agent.key);
    try {
      await updateAgentSettings(agent.key, { enabled: !agent.enabled });
      settingsQuery.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar o agente.");
    } finally {
      setSavingKey(null);
    }
  }

  async function handleAutonomyChange(agent: AgentDto, level: AutonomyLevel) {
    setSavingKey(agent.key);
    try {
      await updateAgentSettings(agent.key, { autonomyLevel: level });
      settingsQuery.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a autonomia.");
    } finally {
      setSavingKey(null);
    }
  }

  /*
   * Fase 8 do doc 19: o erro vem ANTES do esqueleto. `org` só fica null para sempre quando a
   * leitura falhou, e era exatamente aí que o gate de baixo prendia a tela — deixando o
   * `<InlineError>` desta mesma tela inalcançável.
   */
  if (error && !org) {
    return (
      <AdminLayout active="ia-autonomia" title="Autonomia">
        <InlineError message={error} variant="banner" />
      </AdminLayout>
    );
  }

  if (loading || !org) {
    return (
      <AdminLayout active="ia-autonomia" title="Autonomia">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-autonomia"
      title="Autonomia"
      description="Níveis de autonomia real por agente (doc 01 §11) — do desligamento total (N0) até pacotes de aprovação."
    >
      <SectionCard bodyClassName="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="font-sans text-[13px] font-semibold text-text">
              IA habilitada para esta organização (N0)
            </h4>
            <p className="font-sans text-[11px] text-text-muted">
              Desligando, nenhum agente chama nenhum provedor de IA — o produto continua funcional
              normalmente (doc 00 §5 regra 9).
            </p>
          </div>
          <Button
            id="ai-enabled-toggle"
            variant={org.aiEnabled ? "primary" : "secondary"}
            className="h-8 px-3 text-xs"
            onClick={() => void handleToggleAiEnabled()}
          >
            {org.aiEnabled ? "Habilitada" : "Desabilitada"}
          </Button>
        </div>
      </SectionCard>

      {error ? <InlineError message={error} /> : null}

      {/*
        Fase 0 do doc 20 — a medição vem ANTES da configuração de propósito: a pergunta que esta
        tela passa a responder é "o que já pode virar automático, e com que número", e o ajuste
        manual por agente é a resposta de exceção, não a primeira coisa a se olhar. Os cartões de
        agente abaixo ficam intocados — são contrato de duas specs e2e.
      */}
      <AutonomyMeasurement />

      <h3 className="mt-2 font-sans text-[13px] font-semibold text-text">Nível base por agente</h3>

      <div className="flex flex-col gap-2">
        {agents.map((agent) => (
          <div
            key={agent.key}
            className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-4 py-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-sans text-[13px] font-semibold text-text">{agent.name}</div>
                <p className="font-sans text-[11px] text-text-muted">{agent.baselineActionLabel}</p>
              </div>
              <Badge variant={agent.enabled ? "success" : "inactive"}>
                {agent.enabled ? "Habilitado" : "Desabilitado"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                id={`autonomy-select-${agent.key}`}
                value={agent.autonomyLevel}
                disabled={savingKey === agent.key}
                onChange={(e) => void handleAutonomyChange(agent, e.target.value as AutonomyLevel)}
                className="h-8 rounded-ds border border-border bg-surface px-2 font-sans text-xs text-text"
              >
                {AUTONOMY_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <Button
                variant="secondary"
                className="h-8 px-2.5 text-[11px]"
                disabled={savingKey === agent.key}
                onClick={() => void handleAgentToggle(agent)}
              >
                {agent.enabled ? "Desabilitar" : "Habilitar"}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </AdminLayout>
  );
}
