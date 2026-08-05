import type { AgentRunLimits, ModelCallUsage } from "../ports.js";

// Controles de limite (doc 06 §11.6: "limite de passos", "limite de tokens", "limite de custo",
// "timeout") num único objeto por run - o AgentRuntime consulta isto a cada step, antes de gastar
// dinheiro numa próxima chamada de modelo, não só depois (checar só depois permitiria estourar o
// orçamento por um step inteiro).
export class BudgetTracker {
  private steps = 0;
  private tokens = 0;
  private costUsd = 0;
  private readonly startedAt = Date.now();

  constructor(private readonly limits: AgentRunLimits) {}

  // Chamado ANTES de iniciar mais um step - decide se o loop deve nem tentar.
  checkBeforeStep(): "ok" | "max_steps" | "max_tokens" | "max_cost" | "timeout" {
    if (this.steps >= this.limits.maxSteps) return "max_steps";
    if (this.tokens >= this.limits.maxTokens) return "max_tokens";
    if (this.costUsd >= this.limits.maxCostUsd) return "max_cost";
    if (Date.now() - this.startedAt >= this.limits.timeoutMs) return "timeout";
    return "ok";
  }

  recordStep(usage: ModelCallUsage): void {
    this.steps += 1;
    this.tokens += usage.inputTokens + usage.outputTokens;
    this.costUsd = Math.round((this.costUsd + usage.costUsd) * 1_000_000) / 1_000_000;
  }

  snapshot() {
    return { steps: this.steps, tokens: this.tokens, costUsd: this.costUsd, elapsedMs: Date.now() - this.startedAt, limits: this.limits };
  }
}

// Circuito de falha (doc 06 §11.6: "circuito de falha") - não é um circuit breaker clássico com
// estado persistido entre runs (isso seria uma decisão de Gate F, com métricas agregadas por
// provider); aqui é escopado a UM run: depois de N falhas consecutivas do provider primário
// dentro do mesmo run, abre o circuito e força o AgentRuntime a tentar o fallbackModel (se
// existir) em vez de insistir no primário.
export class RunScopedCircuitBreaker {
  private consecutiveFailures = 0;

  constructor(private readonly failureThreshold = 1) {}

  recordFailure(): void {
    this.consecutiveFailures += 1;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
  }

  get isOpen(): boolean {
    return this.consecutiveFailures >= this.failureThreshold;
  }
}
