import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { SETUP_STEPS, type SetupWizardData } from "./steps";

const STORAGE_KEY = "cmcrm.setup";

interface StoredState {
  stepIndex: number;
  data: SetupWizardData;
}

function loadStored(): StoredState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { stepIndex: 0, data: {} };
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    return {
      stepIndex: typeof parsed.stepIndex === "number" ? parsed.stepIndex : 0,
      data: parsed.data ?? {},
    };
  } catch {
    return { stepIndex: 0, data: {} };
  }
}

interface SetupWizardContextValue {
  stepIndex: number;
  data: SetupWizardData;
  goToStep: (index: number) => void;
  patchData: (partial: SetupWizardData) => void;
  resetWizard: () => void;
}

const SetupWizardContext = createContext<SetupWizardContextValue | null>(null);

/**
 * Estado compartilhado do wizard de Setup (Fase 5, doc 08): índice global
 * (0-11) entre as 12 etapas do wireframe e os dados acumulados de cada
 * etapa. Persistido em `localStorage` ("O progresso é salvo automaticamente",
 * copy do wireframe) para sobreviver a reload; montado uma vez na rota-layout
 * `/setup`, então preservado enquanto o usuário navega entre as 6 rotas
 * filhas (só o `Outlet` remonta, não este provider).
 */
export function SetupWizardProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [state, setState] = useState<StoredState>(() => loadStored());

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  const value = useMemo<SetupWizardContextValue>(
    () => ({
      stepIndex: state.stepIndex,
      data: state.data,
      goToStep: (index: number) => {
        const clamped = Math.max(0, Math.min(index, SETUP_STEPS.length - 1));
        setState((prev) => ({ ...prev, stepIndex: clamped }));
        void navigate({ to: SETUP_STEPS[clamped]!.route });
      },
      patchData: (partial: SetupWizardData) => {
        setState((prev) => ({ ...prev, data: { ...prev.data, ...partial } }));
      },
      resetWizard: () => {
        localStorage.removeItem(STORAGE_KEY);
        setState({ stepIndex: 0, data: {} });
      },
    }),
    [state, navigate],
  );

  return <SetupWizardContext.Provider value={value}>{children}</SetupWizardContext.Provider>;
}

export function useSetupWizard(): SetupWizardContextValue {
  const ctx = useContext(SetupWizardContext);
  if (!ctx) throw new Error("useSetupWizard deve ser usado dentro de SetupWizardProvider");
  return ctx;
}

/**
 * Sub-passos locais de uma rota do wizard (ex. `/setup/organization` agrupa
 * "admin", "organization", "teams"). Corrige o passo global para o primeiro
 * da rota se, por navegação direta de URL, ele cair fora do intervalo desta
 * rota — mesmo padrão de guard simples já usado nas rotas de `/app`.
 */
export function useSetupStepGroup(stepKeys: string[]) {
  const { stepIndex, goToStep, data, patchData } = useSetupWizard();
  const globalIndices = stepKeys.map((key) => SETUP_STEPS.findIndex((s) => s.key === key));
  // Não vazio: todo chamador passa pelo menos uma chave de etapa válida.
  const firstIndex = globalIndices[0]!;
  const lastIndex = globalIndices[globalIndices.length - 1]!;
  const rawLocal = stepIndex - firstIndex;
  const localIndex = rawLocal >= 0 && rawLocal < stepKeys.length ? rawLocal : 0;

  // Corrige só na montagem (navegação direta de URL para um passo fora do
  // intervalo desta rota) — rodar a cada mudança de `stepIndex` reverteria
  // também os avanços legítimos que este próprio grupo faz para o próximo
  // grupo/rota, pois o `Outlet` só desmonta este componente depois que a
  // navegação é resolvida, e o efeito via de regra dispara antes disso.
  useEffect(() => {
    if (stepIndex < firstIndex || stepIndex > lastIndex) {
      goToStep(firstIndex);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    stepIndex,
    localIndex,
    isFirstOverall: stepIndex === 0,
    isLastOverall: stepIndex === SETUP_STEPS.length - 1,
    next: () => goToStep(stepIndex + 1),
    prev: () => goToStep(stepIndex - 1),
    data,
    patchData,
  };
}
