import { createRoute, redirect } from "@tanstack/react-router";
import { getActiveUser } from "../../auth/sessao.js";
import { AppShellLayout } from "../../pages/AppShellLayout.js";
import { rootRoute } from "../root.js";

/**
 * Guard real (não o `localStorage.getItem("cmcrm.auth") === "true"` do protótipo Gate D):
 * exige uma sessão OIDC real e não expirada antes de renderizar o App Shell (doc 10 §3).
 * Fase 1: vira rota-layout (`AppShellLayout` + `<Outlet/>`) — ver `routes/app/index.tsx` e
 * `routes/app/admin/index.tsx` para as rotas filhas.
 */
export const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app",
  beforeLoad: async () => {
    const user = await getActiveUser();
    if (!user) {
      throw redirect({ to: "/login" });
    }
  },
  component: AppShellLayout,
});
