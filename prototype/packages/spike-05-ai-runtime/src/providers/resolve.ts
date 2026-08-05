import type { ModelProvider, TenantContext } from "../ports.js";
import { getByoCredential } from "../credentials/api.js";
import type { BuiltInProvider } from "../credentials/store.js";
import { createOpenAiModelProvider } from "./openai.js";
import { createAnthropicModelProvider } from "./anthropic.js";
import { createGoogleModelProvider } from "./google.js";

// Ordem de resolução de credencial para um provider embutido (doc06 §22 Spike08, critério
// "BYO"): 1) chave própria do tenant, cadastrada via credentials/api.ts (painel de controle);
// 2) chave temporária da plataforma, fonte atual = CMSaaS (decisão explícita do proprietário do
// produto para este spike: usar as chaves já provisionadas no CMSaaS via env local, sem ainda
// integrar o gateway HTTP real - ver providers/cloudmountain.ts e ADR 0005 §3.6/§7). Nenhuma
// chave é lida de lugar nenhum além destes dois - nunca de um valor hardcoded no código.
const PLATFORM_ENV_VAR: Record<BuiltInProvider, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
};

export interface ResolvedProvider {
  provider: ModelProvider;
  source: "byo" | "platform_temp";
}

function buildProvider(provider: BuiltInProvider, apiKey: string, modelId: string): ModelProvider {
  if (provider === "openai") return createOpenAiModelProvider(apiKey, modelId);
  if (provider === "anthropic") return createAnthropicModelProvider(apiKey, modelId);
  return createGoogleModelProvider(apiKey, modelId);
}

export function resolveModelProvider(ctx: TenantContext, provider: BuiltInProvider, modelId: string): ResolvedProvider {
  const byoKey = getByoCredential(ctx.organizationId, provider);
  if (byoKey) {
    return { provider: buildProvider(provider, byoKey, modelId), source: "byo" };
  }
  // Non-null: PLATFORM_ENV_VAR é um Record<BuiltInProvider, string> completo, cobrindo os 3
  // únicos valores possíveis de `provider` - noUncheckedIndexedAccess não sabe disso.
  const envVar = PLATFORM_ENV_VAR[provider]!;
  const platformKey = process.env[envVar];
  if (!platformKey) {
    throw new Error(`Nenhuma credencial disponível para "${provider}": tenant ${ctx.organizationId} não cadastrou BYO e a chave temporária de plataforma (${envVar}) não está configurada.`);
  }
  return { provider: buildProvider(provider, platformKey, modelId), source: "platform_temp" };
}

// Cadeia de fallback fixa deste spike (doc06 §22 Spike08, critério "fallback") - primário
// Anthropic, secundário OpenAI. Em produção esta ordem viria de config por tenant/tarefa (a
// pendência cross-project nº5 do doc07 §2.19: "escolha do melhor modelo por tipo de tarefa",
// centralizada no CMSaaS) - fixa aqui só porque este spike prova o MECANISMO, não a política.
export function resolveFallbackChain(_ctx: TenantContext): [{ provider: BuiltInProvider; modelId: string }, { provider: BuiltInProvider; modelId: string }] {
  return [
    { provider: "anthropic", modelId: "claude-haiku-4-5" },
    { provider: "openai", modelId: "gpt-4o-mini" },
  ];
}
