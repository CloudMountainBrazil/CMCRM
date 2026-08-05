import { createGoogle } from "@ai-sdk/google";
import type { ModelProvider } from "../ports.js";
import { createModelProviderFromLanguageModel } from "./base.js";
import { pricingFor } from "./pricing.js";

// Mesmo achado já documentado no CMSaaS (fleet-manager/server/utils/aiProxyClient.ts): esta
// instalação usa uma chave Gemini emitida pelo AI Studio, "build-scoped" - uma chamada sem o
// header `User-Agent: aistudio-build` recebe 401 ACCESS_TOKEN_TYPE_UNSUPPORTED de verdade, mesmo
// com a chave correta. Replicado aqui porque a mesma chave (fonte temporária CMSaaS, ver ADR
// 0005 §3) é usada neste spike.
export function createGoogleModelProvider(apiKey: string, modelId: string): ModelProvider {
  const provider = createGoogle({ apiKey, headers: { "User-Agent": "aistudio-build" } });
  return createModelProviderFromLanguageModel("google", modelId, provider(modelId), pricingFor(modelId));
}
