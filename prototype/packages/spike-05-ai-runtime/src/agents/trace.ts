import { sanitizeObjectForLog } from "../security/sanitize.js";
import type { ModelCallUsage } from "../ports.js";

// Run trace (doc 06 §11.6, "trace") - registro estruturado de cada step de um run de agente,
// suficiente para auditoria: o que o modelo viu, o que decidiu, qual tool rodou, quanto custou,
// sem nunca guardar segredo em texto puro (tudo passa por sanitizeObjectForLog antes de virar
// parte do trace ou ir para stdout).
export type TraceStepKind = "model_call" | "tool_call" | "approval_wait" | "approval_result" | "handoff" | "circuit_fallback" | "budget_stop";

export interface TraceStep {
  index: number;
  kind: TraceStepKind;
  timestamp: string;
  detail: unknown;
  usage?: ModelCallUsage;
}

export class RunTrace {
  readonly runId: string;
  readonly agentName: string;
  readonly agentVersion: string;
  readonly organizationId: string;
  readonly startedAt: string;
  readonly steps: TraceStep[] = [];
  private cumulativeUsage: ModelCallUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

  constructor(runId: string, agentName: string, agentVersion: string, organizationId: string) {
    this.runId = runId;
    this.agentName = agentName;
    this.agentVersion = agentVersion;
    this.organizationId = organizationId;
    this.startedAt = new Date().toISOString();
  }

  record(kind: TraceStepKind, detail: unknown, usage?: ModelCallUsage): TraceStep {
    if (usage) {
      this.cumulativeUsage = {
        inputTokens: this.cumulativeUsage.inputTokens + usage.inputTokens,
        outputTokens: this.cumulativeUsage.outputTokens + usage.outputTokens,
        costUsd: Math.round((this.cumulativeUsage.costUsd + usage.costUsd) * 1_000_000) / 1_000_000,
      };
    }
    const step: TraceStep = { index: this.steps.length, kind, timestamp: new Date().toISOString(), detail: sanitizeObjectForLog(detail), usage };
    this.steps.push(step);
    return step;
  }

  get usage(): ModelCallUsage {
    return this.cumulativeUsage;
  }

  toJSON() {
    return {
      runId: this.runId,
      agentName: this.agentName,
      agentVersion: this.agentVersion,
      organizationId: this.organizationId,
      startedAt: this.startedAt,
      steps: this.steps,
      totalUsage: this.cumulativeUsage,
    };
  }
}
