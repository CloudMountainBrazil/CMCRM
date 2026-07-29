import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Toast, ToastProvider as DesignSystemToastProvider } from "design-system";

/*
 * Toast global do App Shell (introduzido na Fase 6, Meu Dia, para dar
 * feedback de "executar ação"/"concluir tarefa"/"adiar"/"ignorar" — doc 05
 * §9.2). `Toast` do design-system é controlado (um `open`/`message` por
 * vez, sem fila própria); como só uma ação de cada vez é disparada pelo
 * usuário, um único slot é suficiente. Fica no App Shell, não em Meu Dia,
 * porque outras telas (Fases 7+) também vão precisar de feedback de ação.
 */
interface ToastContextValue {
  showToast: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function AppToastProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; message: string }>({ open: false, message: "" });

  const showToast = useCallback((message: string) => {
    setState({ open: true, message });
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      <DesignSystemToastProvider>
        {children}
        <Toast open={state.open} onOpenChange={(open) => setState((current) => ({ ...current, open }))} message={state.message} />
      </DesignSystemToastProvider>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast deve ser usado dentro de AppToastProvider");
  }
  return context;
}
