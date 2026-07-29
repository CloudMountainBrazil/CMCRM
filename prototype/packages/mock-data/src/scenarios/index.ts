import { cloneBaseSnapshot } from "../fixtures";
import type { Snapshot } from "../types";
import { scenarioDefinitions } from "./definitions";
import type { ScenarioDefinition, ScenarioId } from "./types";

export * from "./types";
export { scenarioDefinitions } from "./definitions";

export const DEFAULT_SCENARIO_ID: ScenarioId = "operacao-saudavel";

const scenariosById = new Map<ScenarioId, ScenarioDefinition>(scenarioDefinitions.map((scenario) => [scenario.id, scenario]));

export function listScenarios(): ScenarioDefinition[] {
  return [...scenarioDefinitions].sort((a, b) => a.number - b.number);
}

export function isScenarioId(value: string): value is ScenarioId {
  return scenariosById.has(value as ScenarioId);
}

export function getScenario(id: ScenarioId): ScenarioDefinition {
  const scenario = scenariosById.get(id);
  if (!scenario) {
    throw new Error(`Cenário desconhecido: ${id}`);
  }
  return scenario;
}

/** Resolve o snapshot completo para um cenário, sempre a partir de uma cópia nova do fixture base. */
export function resolveSnapshot(id: ScenarioId): Snapshot {
  return getScenario(id).apply(cloneBaseSnapshot());
}
