import type { ErrorComponentProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { Button, EmptyState } from "design-system";
import { ApiError } from "../api/client.js";

/**
 * Doc 18 §2 Fase 2, item 1: até esta fase, zero Error Boundary em `apps/web` — uma exceção
 * de render em qualquer uma das 45 páginas derrubava a aplicação inteira (tela branca),
 * sem fallback. Ligado via `defaultErrorComponent` em `router.ts`: o TanStack Router
 * envolve CADA rota casada (`Match`) na sua própria `CatchBoundary` quando existe um
 * `errorComponent` padrão — um erro dentro de uma página substitui só o conteúdo daquela
 * rota (mantém `AppShellLayout`/nav visível quando o erro acontece numa rota filha de
 * `/app`), não a árvore inteira.
 */
export function RouteErrorFallback({ error, reset }: ErrorComponentProps) {
  return (
    <div className="p-6">
      <EmptyState
        title="Algo deu errado nesta tela"
        description={
          // Revisão de segurança dedicada (doc 18 §2 Fase 2): mesma convenção já usada em
          // todo o resto do app (`TodayPage.tsx`, `OpportunitiesPage.tsx` etc.) — só mostra a
          // mensagem crua quando vem de `ApiError` (controlada pelo backend, pensada para
          // exibição); qualquer outro erro (TypeError, exceção de terceiro) cai em texto
          // genérico, para não vazar detalhe de implementação nem stack.
          error instanceof ApiError
            ? `Um erro inesperado interrompeu o carregamento: ${error.message}`
            : "Um erro inesperado interrompeu o carregamento desta tela."
        }
        action={
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => reset()}>
              Tentar novamente
            </Button>
            <Link to="/app">
              <Button variant="secondary">Voltar para o início</Button>
            </Link>
          </div>
        }
      />
    </div>
  );
}
