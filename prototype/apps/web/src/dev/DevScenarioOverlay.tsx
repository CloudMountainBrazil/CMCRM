import { useEffect, useState } from "react";
import { getActiveScenarioId, listScenarios, setActiveScenarioId, subscribeToScenarioChanges } from "mock-data";
import type { ScenarioId } from "mock-data";

/**
 * Painel de desenvolvimento para alternar entre os 15 cenários de dados
 * (doc 05 §7). Fechado por padrão; nunca deve aparecer em screenshots finais
 * (Fase 14/15 devem removê-lo do DOM antes de capturar, via
 * `[data-dev-overlay="root"]`). Estilo deliberadamente neutro/utilitário —
 * não usa o design system, que só passa a vestir `apps/web` na Fase 4.
 */
export function DevScenarioOverlay() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeId, setActiveId] = useState<ScenarioId>(() => getActiveScenarioId());

  useEffect(() => subscribeToScenarioChanges(setActiveId), []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.altKey && event.shiftKey && event.code === "KeyC") {
        setIsOpen((current) => !current);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div data-dev-overlay="root" className="fixed bottom-3 right-3 z-[999] text-[12px]">
      <button
        type="button"
        data-dev-overlay="toggle"
        onClick={() => setIsOpen((current) => !current)}
        className="rounded-full border border-neutral-300 bg-white px-3 py-1.5 text-neutral-600 shadow-sm hover:text-neutral-900"
      >
        ⚙ Cenário: {activeId}
      </button>
      {isOpen ? (
        <div
          data-dev-overlay="panel"
          className="mt-2 max-h-[70vh] w-[340px] overflow-y-auto rounded-lg border border-neutral-300 bg-white p-2 shadow-lg"
        >
          <p className="mb-2 px-1 text-[11px] font-semibold tracking-wide text-neutral-500 uppercase">
            Cenários de dados (doc 05 §7) — Alt+Shift+C alterna este painel
          </p>
          <ul className="flex flex-col gap-1">
            {listScenarios().map((scenario) => (
              <li key={scenario.id}>
                <button
                  type="button"
                  onClick={() => setActiveScenarioId(scenario.id)}
                  aria-pressed={scenario.id === activeId}
                  className={`w-full rounded-md px-2 py-1.5 text-left ${
                    scenario.id === activeId ? "bg-blue-50 text-blue-700" : "text-neutral-700 hover:bg-neutral-100"
                  }`}
                >
                  <span className="font-semibold">
                    {scenario.number}. {scenario.label}
                  </span>
                  <span className="block text-[11px] text-neutral-500">{scenario.description}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
