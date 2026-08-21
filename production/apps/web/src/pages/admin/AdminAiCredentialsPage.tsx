import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, Button, SectionCard, Select, SkeletonStack } from "design-system";
import {
  getOrgAiSettings,
  updateOrgAiSettings,
  type AiByoProvider,
  type OrgAiSettingsDto,
} from "../../api/ai.js";
import { ApiError } from "../../api/client.js";
import { AdminLayout } from "./AdminLayout.js";

const PROVIDER_OPTIONS: { value: AiByoProvider; label: string }[] = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "gemini", label: "Google Gemini" },
];

const PROVIDER_LABEL: Record<AiByoProvider, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};

const PROVIDER_KEY_PLACEHOLDER: Record<AiByoProvider, string> = {
  openai: "sk-...",
  anthropic: "sk-ant-...",
  gemini: "AIza...",
};

/**
 * `/app/admin/ai/credentials` (Fase 10, doc 10 §3) — era `StubPage`. Formulário real de BYO
 * Key (doc 01 §5.3, ADR 0005 §4 item 7 "BYO é a via primária") — a organização de teste desta
 * fase usa a chave compartilhada da plataforma (`OPENAI_API_KEY` do `.env` do host) como
 * fallback real, mas o formulário grava/cifra/mascara uma chave própria de verdade
 * (`organizations.ai_byo_api_key_ciphertext`, AES-256-GCM, mesma chave de `integrations`).
 * Orçamento mensal real (doc 01 §11.3) também vive aqui — dial adjacente ao consumo da
 * própria credencial.
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc20 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function AdminAiCredentialsPage() {
  const [org, setOrg] = useState<OrgAiSettingsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [providerInput, setProviderInput] = useState<AiByoProvider>("openai");
  const [budgetInput, setBudgetInput] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getOrgAiSettings()
      .then((data) => {
        setOrg(data);
        setBudgetInput(String(data.monthlyBudgetUsd));
      })
      .catch((err) => setError(mensagemDeCarregamento(err, "as credenciais de IA")))
      .finally(() => setLoading(false));
  }, []);

  async function handleSaveKey() {
    if (!keyInput.trim()) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await updateOrgAiSettings({
        byoProvider: providerInput,
        byoApiKey: keyInput.trim(),
      });
      setOrg(updated);
      setKeyInput("");
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a chave.");
    } finally {
      setSaving(false);
    }
  }

  async function handleClearKey() {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateOrgAiSettings({ clearByoKey: true });
      setOrg(updated);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível remover a chave.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBudget() {
    const parsed = Number(budgetInput.replace(",", "."));
    if (Number.isNaN(parsed) || parsed < 0) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateOrgAiSettings({ monthlyBudgetUsd: parsed });
      setOrg(updated);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar o orçamento.");
    } finally {
      setSaving(false);
    }
  }

  /* Fase 8 do doc 19: mesmo defeito de ordem de gate de `AdminAiAutonomyPage`. */
  if (error && !org) {
    return (
      <AdminLayout active="ia-credenciais" title="Credenciais de IA">
        <InlineError message={error} variant="banner" />
      </AdminLayout>
    );
  }

  if (loading || !org) {
    return (
      <AdminLayout active="ia-credenciais" title="Credenciais de IA">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="ia-credenciais"
      title="Credenciais de IA"
      description="BYO Key real (doc 01 §5.3) e orçamento mensal — a organização usa a chave da plataforma como fallback quando não há BYO configurada."
    >
      <SectionCard bodyClassName="flex max-w-md flex-col gap-3">
        <div className="flex items-center justify-between">
          <h4 className="font-sans text-[13px] font-semibold text-text">Fonte ativa</h4>
          <Badge
            variant={
              org.activeSource === "byo"
                ? "success"
                : org.activeSource === "plataforma"
                  ? "warning"
                  : "danger"
            }
          >
            {org.activeSource === "byo"
              ? "Chave própria (BYO)"
              : org.activeSource === "plataforma"
                ? "Chave da plataforma (fallback)"
                : "Nenhuma credencial"}
          </Badge>
        </div>
        {org.byoConfigured ? (
          <p className="font-sans text-xs text-text-soft">
            Chave própria cadastrada ({org.byoProvider ? PROVIDER_LABEL[org.byoProvider] : "—"}):{" "}
            <span className="font-mono">{org.byoKeyMasked}</span>
          </p>
        ) : (
          <p className="font-sans text-xs text-text-muted">
            Nenhuma chave própria cadastrada —{" "}
            {org.platformKeyConfigured
              ? "usando a chave compartilhada da plataforma (OpenAI)."
              : "e a plataforma também não tem chave configurada."}
          </p>
        )}

        <label className="flex flex-col gap-1.5">
          <span className="font-sans text-xs font-medium text-text">Provedor</span>
          <Select
            id="byo-provider-select"
            value={providerInput}
            onValueChange={(v) => setProviderInput(v as AiByoProvider)}
            options={PROVIDER_OPTIONS}
          />
        </label>

        {/*
          Fase 2 (doc 14 §2, "Escopo — adapters não provados"): o plano exige provar cada
          adaptador com credencial real OU marcá-lo explicitamente como não suportado na UI.
          Anthropic e Gemini nunca foram executados de verdade — o administrador precisa saber
          disso ANTES de cadastrar uma chave e descobrir na produção.
        */}
        <div
          data-testid={`provider-verification-${providerInput}`}
          className={`flex flex-col gap-1 rounded-ds border p-3 ${
            org.providerVerification?.[providerInput]?.verified
              ? "border-success/40 bg-success/5"
              : "border-warning/50 bg-warning/5"
          }`}
        >
          <div className="flex items-center gap-2">
            <Badge
              variant={org.providerVerification?.[providerInput]?.verified ? "success" : "warning"}
            >
              {org.providerVerification?.[providerInput]?.verified
                ? "Adaptador verificado"
                : "Adaptador NÃO verificado"}
            </Badge>
            {org.providerVerification?.[providerInput]?.verifiedAt ? (
              <span className="font-sans text-[11px] text-text-muted">
                verificado em{" "}
                {new Date(org.providerVerification[providerInput].verifiedAt!).toLocaleDateString(
                  "pt-BR",
                )}
              </span>
            ) : null}
          </div>
          <p className="font-sans text-xs text-text-soft">
            {org.providerVerification?.[providerInput]?.note}
          </p>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="font-sans text-xs font-medium text-text">
            Cadastrar/trocar chave própria (BYO) da {PROVIDER_LABEL[providerInput]}
          </span>
          <input
            id="byo-api-key-input"
            type="password"
            placeholder={PROVIDER_KEY_PLACEHOLDER[providerInput]}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
          />
        </label>
        <div className="flex gap-2">
          <Button
            variant="primary"
            className="h-8 px-3 text-xs"
            disabled={saving || !keyInput.trim()}
            onClick={() => void handleSaveKey()}
          >
            Salvar chave
          </Button>
          {org.byoConfigured ? (
            <Button
              variant="secondary"
              className="h-8 px-3 text-xs"
              disabled={saving}
              onClick={() => void handleClearKey()}
            >
              Remover e usar a da plataforma
            </Button>
          ) : null}
        </div>

        <hr className="border-border" />

        <label className="flex flex-col gap-1.5">
          <span className="font-sans text-xs font-medium text-text">
            Orçamento mensal de IA (US$)
          </span>
          <input
            id="ai-monthly-budget-input"
            type="text"
            inputMode="decimal"
            value={budgetInput}
            onChange={(e) => setBudgetInput(e.target.value)}
            className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
          />
        </label>
        <p className="font-sans text-[11px] text-text-muted">
          Consumo real este mês ({org.currentMonthKey}): US$ {org.currentMonthUsageUsd.toFixed(4)}{" "}
          de US$ {org.monthlyBudgetUsd.toFixed(2)}.
        </p>
        <Button
          variant="secondary"
          className="h-8 self-start px-3 text-xs"
          disabled={saving}
          onClick={() => void handleSaveBudget()}
        >
          Salvar orçamento
        </Button>

        {error ? <InlineError message={error} /> : null}
        {saved && !error ? <p className="font-sans text-[12px] text-success">Salvo.</p> : null}
      </SectionCard>
    </AdminLayout>
  );
}
