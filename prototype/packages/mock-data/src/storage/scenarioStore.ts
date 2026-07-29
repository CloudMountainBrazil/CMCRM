import { DEFAULT_SCENARIO_ID, isScenarioId } from "../scenarios";
import type { ScenarioId } from "../scenarios";

const STORAGE_KEY = "cmcrm-prototype:scenario";
const QUERY_PARAM = "scenario";

type Listener = (id: ScenarioId) => void;

let activeScenarioId: ScenarioId = readInitialScenarioId();
const listeners = new Set<Listener>();

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

function readFromQueryParam(): ScenarioId | undefined {
  if (!hasWindow()) return undefined;
  const value = new URLSearchParams(window.location.search).get(QUERY_PARAM);
  return value && isScenarioId(value) ? value : undefined;
}

function readFromLocalStorage(): ScenarioId | undefined {
  if (!hasWindow()) return undefined;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && isScenarioId(value) ? value : undefined;
  } catch {
    // localStorage pode não estar disponível (modo privado, política de cookies) — cai no default.
    return undefined;
  }
}

/** Prioridade: query param (deep-link, permite Playwright fixar o cenário) > localStorage (persistência entre reloads) > default. */
function readInitialScenarioId(): ScenarioId {
  return readFromQueryParam() ?? readFromLocalStorage() ?? DEFAULT_SCENARIO_ID;
}

function persist(id: ScenarioId): void {
  if (!hasWindow()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // ver readFromLocalStorage.
  }
  const url = new URL(window.location.href);
  url.searchParams.set(QUERY_PARAM, id);
  window.history.replaceState(window.history.state, "", url);
}

export function getActiveScenarioId(): ScenarioId {
  return activeScenarioId;
}

export function setActiveScenarioId(id: ScenarioId): void {
  if (id === activeScenarioId) return;
  activeScenarioId = id;
  persist(id);
  for (const listener of listeners) listener(id);
}

export function subscribeToScenarioChanges(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
