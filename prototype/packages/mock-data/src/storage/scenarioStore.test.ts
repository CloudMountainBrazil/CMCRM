import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SCENARIO_ID } from "../scenarios";
import { getActiveScenarioId, setActiveScenarioId, subscribeToScenarioChanges } from "./scenarioStore";

afterEach(() => {
  setActiveScenarioId(DEFAULT_SCENARIO_ID);
});

describe("scenarioStore (ambiente sem window — comportamento em memória)", () => {
  it("começa no cenário default", () => {
    expect(getActiveScenarioId()).toBe(DEFAULT_SCENARIO_ID);
  });

  it("setActiveScenarioId atualiza o cenário ativo e notifica os assinantes", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToScenarioChanges(listener);

    setActiveScenarioId("sem-registros");

    expect(getActiveScenarioId()).toBe("sem-registros");
    expect(listener).toHaveBeenCalledWith("sem-registros");

    unsubscribe();
  });

  it("não notifica assinantes quando o cenário já é o ativo", () => {
    setActiveScenarioId("mobile");
    const listener = vi.fn();
    const unsubscribe = subscribeToScenarioChanges(listener);

    setActiveScenarioId("mobile");

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("unsubscribe interrompe as notificações", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToScenarioChanges(listener);
    unsubscribe();

    setActiveScenarioId("dados-ambiguos");

    expect(listener).not.toHaveBeenCalled();
  });
});
