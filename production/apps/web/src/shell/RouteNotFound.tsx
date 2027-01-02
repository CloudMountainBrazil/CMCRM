import { Link } from "@tanstack/react-router";
import { Button, EmptyState } from "./ui.js";

/**
 * U-CRMA-12 (CMCRM-012): sem isto, uma rota não casada caía no fallback padrão do
 * TanStack Router ("Not Found", em inglês, fora do `AppShellLayout`/chrome). Ligado via
 * `defaultNotFoundComponent` em `router.ts`, do mesmo jeito que `RouteErrorFallback` liga
 * em `defaultErrorComponent` — mesma convenção de fallback padrão por rota.
 */
export function RouteNotFound() {
  return (
    <div className="p-6">
      <EmptyState
        title="Página não encontrada"
        description="O endereço acessado não existe ou foi removido."
        action={
          <Link to="/app/today" className="inline-flex">
            <Button variant="primary">Voltar para o Meu Dia</Button>
          </Link>
        }
      />
    </div>
  );
}
