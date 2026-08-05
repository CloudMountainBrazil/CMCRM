// Erro normalizado que todo ModelProvider lança - o AgentRuntime (circuito de fallback, doc 06
// §11.6) só conhece este shape, nunca o erro nativo de cada SDK (APICallError da OpenAI é
// diferente do da Anthropic, que é diferente do do Google).
export class ProviderCallError extends Error {
  constructor(
    public readonly providerName: string,
    public readonly modelId: string,
    public readonly kind: "rate_limited" | "auth_error" | "timeout" | "invalid_model" | "unknown",
    message: string,
    public readonly cause?: unknown
  ) {
    super(`[${providerName}:${modelId}] ${message}`);
    this.name = "ProviderCallError";
  }
}

export function classifyProviderError(providerName: string, modelId: string, err: unknown): ProviderCallError {
  const raw = err instanceof Error ? err.message : String(err);
  const status = (err as any)?.statusCode || (err as any)?.status;
  const lower = raw.toLowerCase();
  if (status === 429 || lower.includes("rate limit") || lower.includes("quota")) {
    return new ProviderCallError(providerName, modelId, "rate_limited", raw, err);
  }
  if (status === 401 || status === 403 || lower.includes("invalid api key") || lower.includes("authentication")) {
    return new ProviderCallError(providerName, modelId, "auth_error", raw, err);
  }
  if (status === 404 || lower.includes("model") && lower.includes("not found")) {
    return new ProviderCallError(providerName, modelId, "invalid_model", raw, err);
  }
  if (lower.includes("timeout") || lower.includes("aborted")) {
    return new ProviderCallError(providerName, modelId, "timeout", raw, err);
  }
  return new ProviderCallError(providerName, modelId, "unknown", raw, err);
}
