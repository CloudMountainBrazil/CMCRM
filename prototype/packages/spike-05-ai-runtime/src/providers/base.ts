import { generateText, generateObject, tool, type LanguageModel, type ModelMessage } from "ai";
import type {
  ModelProvider,
  TextGenerationRequest,
  TextGenerationResult,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  ModelCallUsage,
} from "../ports.js";
import { classifyProviderError } from "./errors.js";

// Wiring comum aos 3 providers embutidos (OpenAI/Anthropic/Google) por cima da Vercel AI SDK -
// cada adapter (openai.ts/anthropic.ts/google.ts) só constrói o `LanguageModel` da SDK e chama
// isto. Nenhum outro arquivo do domínio importa `ai` diretamente (doc 06 §11.2).
//
// Decisão deliberada: as tools passadas aqui NUNCA levam `execute` - o AI SDK então devolve
// `toolCalls` sem executar nada sozinho (comportamento documentado da SDK quando uma tool não
// tem `execute`), e para no fim do step. Isto é o que dá ao AgentRuntime (src/agents/runtime.ts)
// o ponto de controle real para aplicar allowlist/risco/aprovação ANTES de qualquer tool
// executar de verdade - se deixássemos a SDK auto-executar via `stopWhen`/`execute`, esses
// controles do doc 06 §11.6 não teriam onde interceptar.

function toUsage(usage: { inputTokens?: number; outputTokens?: number }, pricing: { inputPer1M: number; outputPer1M: number }): ModelCallUsage {
  const inputTokens = usage.inputTokens ?? 0;
  const outputTokens = usage.outputTokens ?? 0;
  const costUsd = (inputTokens / 1_000_000) * pricing.inputPer1M + (outputTokens / 1_000_000) * pricing.outputPer1M;
  return { inputTokens, outputTokens, costUsd: Math.round(costUsd * 1_000_000) / 1_000_000 };
}

export interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
}

export function createModelProviderFromLanguageModel(
  providerName: "openai" | "anthropic" | "google",
  modelId: string,
  languageModel: LanguageModel,
  pricing: ModelPricing
): ModelProvider {
  return {
    id: `${providerName}:${modelId}`,
    providerName,
    modelId,

    async generateText(req: TextGenerationRequest): Promise<TextGenerationResult> {
      const messages: ModelMessage[] = req.messages.map((m) => ({ role: m.role === "tool" ? "assistant" : m.role, content: m.content }) as ModelMessage);
      const tools = req.tools
        ? Object.fromEntries(
            req.tools.map((t) => [t.name, tool({ description: t.description, inputSchema: t.inputSchema as any })])
          )
        : undefined;
      try {
        const result = await generateText({
          model: languageModel,
          system: req.system,
          messages,
          tools,
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: req.signal,
        });
        return {
          text: result.text,
          toolCalls: result.toolCalls.map((tc: any) => ({ toolName: tc.toolName, input: tc.input, toolCallId: tc.toolCallId })),
          usage: toUsage(result.usage, pricing),
          finishReason: result.finishReason,
          raw: result,
        };
      } catch (err) {
        throw classifyProviderError(providerName, modelId, err);
      }
    },

    async generateObject<T>(req: StructuredGenerationRequest): Promise<StructuredGenerationResult<T>> {
      try {
        const result = await generateObject({
          model: languageModel,
          system: req.system,
          prompt: req.prompt,
          schema: req.schema as any,
          maxOutputTokens: req.maxOutputTokens,
          abortSignal: req.signal,
        });
        return { object: result.object as T, usage: toUsage(result.usage, pricing) };
      } catch (err) {
        throw classifyProviderError(providerName, modelId, err);
      }
    },
  };
}
