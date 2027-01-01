import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { useState } from "react";
import { Badge, Button, SectionCard, Select, SkeletonStack } from "./ui.js";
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
import { AvisoCanalInternoDaInstalacao } from "./AvisoCanalInterno.js";
import { useAsyncData } from "../../shared/useAsyncData.js";

const AUTONOMY_OPTIONS: { value: AutonomyLevel; label: string }[] = [
  { value: "automatico_informativo", label: "Automático (informativo)" },
  { value: "pacote_aprovacao", label: "Pacote de aprovação" },
  { value: "aprovacao_antes_envio", label: "Aprovação antes do envio" },
  { value: "sempre_humana", label: "Sempre humana" },
  { value: "n5_opcional", label: "Automático (opcional)" },
];

/**
 * `/app/admin/ai/autonomy` (Fase 10, doc 10 §3) — era `StubPage`. N0 real (doc 01 §11.1:
 * "IA desativada") é o toggle mestre de `organizations.ai_enabled` — desligar aqui e a
 * organização inteira passa a operar sem nenhum provedor de IA configurado (doc 00 §5 regra
 * 9, testado no e2e desta fase). Por agente: habilitar/desabilitar + nível de autonomia
 * (baseline do doc 01 §11.2, editável — "restrições corporativas prevalecem sobre
 * preferências pessoais", doc 01 §11.3). Só o Administrador da Organização edita.
 */
/** R2-09: o que roda sozinho avisa o custo máximo onde é ligado. */
function CustoDoAgente({ chave }: { chave: string }) {
  const custo = useCustoDeIa(`agente:${chave}`);
  return <AvisoDeCustoDeIa custo={custo}>Cada execução é uma ação de IA.</AvisoDeCustoDeIa>;
}

export function AdminAiAutonomyPage() {
  const { pedir, dialogo } = useConfirmacao();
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
      <AdminLayout active="ia-autonomia" title="Autonomia" publishTitle>
        <InlineError message={error} variant="banner" onRetry={recarregar} />
      </AdminLayout>
    );
  }

  if (loading || !org) {
    return (
      <AdminLayout active="ia-autonomia" title="Autonomia" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-autonomia"
      title="Autonomia"
      publishTitle
      description="Níveis de autonomia por agente — do desligamento total até pacotes de aprovação."
    >
      <AvisoCanalInternoDaInstalacao />
      <SectionCard bodyClassName="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="type-card-title text-text">IA habilitada para esta organização</h4>
            <p className="type-aux text-text-muted">
              Desligando, nenhum agente chama nenhum provedor de IA — o produto continua funcional
              normalmente.
            </p>
          </div>
          <Button
            id="ai-enabled-toggle"
            variant={org.aiEnabled ? "primary" : "secondary"}
            className="px-2.5 py-1 type-button-sm"
            onClick={() =>
              pedir({
                titulo: org.aiEnabled
                  ? "Desligar a IA da organização"
                  : "Ligar a IA da organização",
                texto: org.aiEnabled
                  ? "Nenhum agente roda para ninguém até ligar de novo. O que a IA já fez continua."
                  : "Os agentes habilitados voltam a rodar e a consumir o pacote de IA.",
                rotulo: org.aiEnabled ? "Desligar IA" : "Ligar IA",
                acao: handleToggleAiEnabled,
              })
            }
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

      <h3 className="mt-2 type-card-title text-text">Nível base por agente</h3>

      <div className="flex flex-col gap-2">
        {agents.map((agent) => (
          <div
            key={agent.key}
            className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-4 py-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="type-card-title text-text">{agent.name}</div>
                <p className="type-aux text-text-muted">{agent.baselineActionLabel}</p>
                <CustoDoAgente chave={agent.key} />
              </div>
              <Badge variant={agent.enabled ? "success" : "inactive"}>
                {agent.enabled ? "Habilitado" : "Desabilitado"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                id={`autonomy-select-${agent.key}`}
                value={agent.autonomyLevel}
                onValueChange={(value) =>
                  pedir({
                    titulo: `Mudar a autonomia de ${agent.name}`,
                    texto: `Passa de "${AUTONOMY_OPTIONS.find((o) => o.value === agent.autonomyLevel)?.label}" para "${AUTONOMY_OPTIONS.find((o) => o.value === value)?.label}". Vale para as próximas ações; o que já foi feito não muda.`,
                    rotulo: "Mudar autonomia",
                    acao: () => handleAutonomyChange(agent, value as AutonomyLevel),
                  })
                }
                options={AUTONOMY_OPTIONS}
                disabled={savingKey === agent.key}
                className="w-56"
              />
              <Button
                variant="secondary"
                className="px-2.5 py-1 type-button-sm"
                disabled={savingKey === agent.key}
                onClick={() =>
                  pedir({
                    titulo: `${agent.enabled ? "Desabilitar" : "Habilitar"} ${agent.name}`,
                    texto: agent.enabled
                      ? "O agente deixa de rodar até ser habilitado de novo. O que ele já fez continua."
                      : "O agente volta a rodar.",
                    rotulo: agent.enabled ? "Desabilitar" : "Habilitar",
                    acao: () => handleAgentToggle(agent),
                  })
                }
              >
                {agent.enabled ? "Desabilitar" : "Habilitar"}
              </Button>
            </div>
          </div>
        ))}
      </div>
      {dialogo}
    </AdminLayout>
  );
}
