import { describe, expect, it } from "vitest";
import { mapAgentResultToHandoffDecision } from "../src/handoff/mapResult.js";

describe("mapAgentResultToHandoffDecision", () => {
  it("mapeia stoppedReason handoff para decisão de transferência", () => {
    const decision = mapAgentResultToHandoffDecision({ stoppedReason: "handoff", finalText: "" });
    expect(decision.kind).toBe("handoff");
  });

  it("mapeia stoppedReason completed para resposta automatizada", () => {
    const decision = mapAgentResultToHandoffDecision({ stoppedReason: "completed", finalText: "Olá! Como posso ajudar?" });
    expect(decision.kind).toBe("handled");
    if (decision.kind === "handled") {
      expect(decision.replyText).toBe("Olá! Como posso ajudar?");
    }
  });
});
