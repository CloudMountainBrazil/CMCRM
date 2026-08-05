import { describe, it, expect } from "vitest";
import { BudgetTracker, RunScopedCircuitBreaker } from "../src/agents/budget.js";

describe("BudgetTracker", () => {
  it("bloqueia antes do step que estouraria maxSteps", () => {
    const budget = new BudgetTracker({ maxSteps: 1, maxTokens: 100_000, maxCostUsd: 10, timeoutMs: 60_000 });
    expect(budget.checkBeforeStep()).toBe("ok");
    budget.recordStep({ inputTokens: 10, outputTokens: 10, costUsd: 0.001 });
    expect(budget.checkBeforeStep()).toBe("max_steps");
  });

  it("bloqueia por limite de tokens antes de estourar", () => {
    const budget = new BudgetTracker({ maxSteps: 10, maxTokens: 50, maxCostUsd: 10, timeoutMs: 60_000 });
    budget.recordStep({ inputTokens: 30, outputTokens: 25, costUsd: 0.001 });
    expect(budget.checkBeforeStep()).toBe("max_tokens");
  });

  it("bloqueia por limite de custo", () => {
    const budget = new BudgetTracker({ maxSteps: 10, maxTokens: 100_000, maxCostUsd: 0.01, timeoutMs: 60_000 });
    budget.recordStep({ inputTokens: 10, outputTokens: 10, costUsd: 0.02 });
    expect(budget.checkBeforeStep()).toBe("max_cost");
  });
});

describe("RunScopedCircuitBreaker", () => {
  it("abre depois do threshold de falhas consecutivas", () => {
    const breaker = new RunScopedCircuitBreaker(1);
    expect(breaker.isOpen).toBe(false);
    breaker.recordFailure();
    expect(breaker.isOpen).toBe(true);
  });

  it("fecha de novo após um sucesso", () => {
    const breaker = new RunScopedCircuitBreaker(2);
    breaker.recordFailure();
    breaker.recordSuccess();
    breaker.recordFailure();
    expect(breaker.isOpen).toBe(false);
  });
});
