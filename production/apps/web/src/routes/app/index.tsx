import { createRoute, redirect } from "@tanstack/react-router";
import { appRoute } from "./shell.js";

/**
 * Rota-índice de `/app` (exata) — redireciona para `/app/today` (Meu Dia), mesmo
 * comportamento do protótipo (`a tela navegável de validação do Gate E/src/routes/app/shell.tsx`,
 * `appIndexRoute`). Achado real: produção nunca aplicou esse redirect — manteve como tela
 * inicial o conteúdo de prova de sessão/tenant da Fase 0 (`AppShellPage`, token/org_id/
 * SELECT 1 sob RLS), que nunca deveria ter sido a Home real do produto depois que "Meu Dia"
 * ganhou conteúdo de verdade (Fase 4/6) — ninguém voltou para corrigir isso.
 */
export const appIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/app/today" });
  },
});
