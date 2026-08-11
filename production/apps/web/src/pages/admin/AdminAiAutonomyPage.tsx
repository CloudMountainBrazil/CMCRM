import { useEffect, useState } from "react";
import { Badge, Button, SkeletonStack } from "design-system";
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
  const [org, setOrg] = useState<OrgAiSettingsDto | null>(null);
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([getOrgAiSettings(), listAgents()])
      .then(([orgSettings, agentList]) => {
        if (!cancelled) {
          setOrg(orgSettings);
          setAgents(agentList);
        }
      })
      .catch(
        (err) =>
          !cancelled &&
          setError(
            err instanceof ApiError ? err.message : "Não foi possível carregar a autonomia de IA.",
          ),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [generation]);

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
      setGeneration((g) => g + 1);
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
      setGeneration((g) => g + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível atualizar a autonomia.");
    } finally {
      setSavingKey(null);
    }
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
      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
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
      </div>

      {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}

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
