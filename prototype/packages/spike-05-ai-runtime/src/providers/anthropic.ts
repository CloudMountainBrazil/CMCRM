import { createAnthropic } from "@ai-sdk/anthropic";
import type { ModelProvider } from "../ports.js";
import { createModelProviderFromLanguageModel } from "./base.js";
import { pricingFor } from "./pricing.js";

export function createAnthropicModelProvider(apiKey: string, modelId: string): ModelProvider {
  const provider = createAnthropic({ apiKey });
  return createModelProviderFromLanguageModel("anthropic", modelId, provider(modelId), pricingFor(modelId));
}
