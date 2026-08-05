// Camada própria entre o domínio do CMCRM e a Vercel AI SDK (doc 06 §11.2). O domínio nunca
// importa `ai`/`@ai-sdk/*` diretamente - só estas interfaces. Cada adapter em src/providers/
// implementa ModelProvider por cima da SDK; trocar de SDK no futuro (ou adicionar um provider
// local) significa escrever um novo adapter, não tocar em nenhum código de domínio/agente.

export interface TenantContext {
  organizationId: string;
  userId: string;
}

export interface ModelCallUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface TextGenerationRequest {
  system?: string;
  messages: Array<{ role: "user" | "assistant" | "tool"; content: string }>;
  maxOutputTokens?: number;
  tools?: ProviderToolSpec[];
  signal?: AbortSignal;
}

export interface ProviderToolSpec {
  name: string;
  description: string;
  inputSchema: unknown; // zod schema - unknown aqui para não vazar zod para o domínio
}

export interface ProviderToolCall {
  toolName: string;
  input: unknown;
  toolCallId: string;
}

export interface TextGenerationResult {
  text: string;
  toolCalls: ProviderToolCall[];
  usage: ModelCallUsage;
  finishReason: string;
  raw?: unknown;
}

export interface StructuredGenerationRequest {
  system?: string;
  prompt: string;
  schema: unknown; // zod schema
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface StructuredGenerationResult<T> {
  object: T;
  usage: ModelCallUsage;
}

// Adapter para um único modelo/provider de texto. Nunca lança a exceção nativa da SDK direto -
// normaliza para ProviderCallError (src/providers/errors.ts) para que o circuito de
// fallback/retry do AgentRuntime não precise conhecer o shape de erro de cada SDK.
export interface ModelProvider {
  readonly id: string; // ex.: "openai:gpt-4o-mini", "anthropic:claude-haiku-4-5"
  readonly providerName: "openai" | "anthropic" | "google" | "cloudmountain" | "byo";
  readonly modelId: string;
  generateText(req: TextGenerationRequest): Promise<TextGenerationResult>;
  generateObject<T>(req: StructuredGenerationRequest): Promise<StructuredGenerationResult<T>>;
}

export interface EmbeddingProvider {
  readonly id: string;
  embed(texts: string[]): Promise<{ vectors: number[][]; usage: ModelCallUsage }>;
}

export interface TranscriptionProvider {
  readonly id: string;
  transcribe(audio: { mimeType: string; base64Data: string }): Promise<{ text: string; usage: ModelCallUsage }>;
}

export interface VisionProvider {
  readonly id: string;
  describe(image: { mimeType: string; base64Data: string }, prompt: string): Promise<{ text: string; usage: ModelCallUsage }>;
}

// --- Tools nativas (doc 06 §11.3) ---

export type ToolRiskLevel = "low" | "medium" | "high";

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  inputSchema: unknown; // zod schema
  riskLevel: ToolRiskLevel;
  // true => precisa passar pelo ApprovalGateway antes de executar, mesmo se allowlisted.
  requiresApproval: boolean;
  execute: (input: TInput, ctx: TenantContext) => Promise<TOutput>;
}

export interface ToolRegistry {
  register(tool: ToolDefinition<any, any>): void;
  get(name: string): ToolDefinition | undefined;
  // allowlist é por agente/tarefa, não global - um agente de "conversa" não deve nem enxergar
  // ferramentas de "atendimento supervisionado" com risco alto.
  listAllowed(allowlist: string[]): ToolDefinition[];
}

// --- Aprovação humana no loop (doc 06 §11.6) ---

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface ApprovalRequest {
  id: string;
  organizationId: string;
  toolName: string;
  input: unknown;
  reason: string;
  status: ApprovalStatus;
  createdAt: Date;
  resolvedAt?: Date;
  resolvedBy?: string;
}

export interface ApprovalGateway {
  request(req: Omit<ApprovalRequest, "id" | "status" | "createdAt">): Promise<ApprovalRequest>;
  resolve(id: string, status: "approved" | "rejected", resolvedBy: string): Promise<ApprovalRequest>;
  get(id: string): Promise<ApprovalRequest | undefined>;
  waitForResolution(id: string, timeoutMs: number): Promise<ApprovalRequest>;
}

// --- Conhecimento (RAG mínimo - só a interface, sem implementação de retrieval real neste spike) ---

export interface KnowledgeRetriever {
  retrieve(query: string, ctx: TenantContext, topK?: number): Promise<Array<{ text: string; source: string; score: number }>>;
}

// --- Runtime de agentes (doc 06 §11.5, §11.6) ---

export interface AgentDefinition {
  name: string;
  version: string; // versão do prompt/config do agente - vai no RunTrace (controle "versão")
  systemPrompt: string;
  toolAllowlist: string[];
  model: ModelProvider;
  fallbackModel?: ModelProvider;
  limits: AgentRunLimits;
}

export interface AgentRunLimits {
  maxSteps: number;
  maxTokens: number;
  maxCostUsd: number;
  timeoutMs: number;
}

export interface AgentRunResult {
  runId: string;
  finalText: string;
  steps: number;
  usage: ModelCallUsage;
  stoppedReason: "completed" | "max_steps" | "max_tokens" | "max_cost" | "timeout" | "approval_rejected" | "circuit_open" | "handoff";
  trace: unknown; // RunTrace - tipado em src/agents/trace.ts
}

export interface AgentRuntime {
  run(agent: AgentDefinition, ctx: TenantContext, userMessage: string): Promise<AgentRunResult>;
}
