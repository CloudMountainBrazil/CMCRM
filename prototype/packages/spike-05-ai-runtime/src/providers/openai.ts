import { createOpenAI } from "@ai-sdk/openai";
import type { ModelProvider } from "../ports.js";
import { createModelProviderFromLanguageModel } from "./base.js";
import { pricingFor } from "./pricing.js";

export function createOpenAiModelProvider(apiKey: string, modelId: string): ModelProvider {
  const provider = createOpenAI({ apiKey });
  return createModelProviderFromLanguageModel("openai", modelId, provider(modelId), pricingFor(modelId));
}
