import { Outlet, createRoute, redirect } from "@tanstack/react-router";
import type { Session } from "mock-data";
import { AppShellLayout } from "../../shell/AppShell";
import { isAuthenticated } from "../../shell/auth";
import { rootRoute } from "../root";

/** Guard 1: sem sessão simulada → `/login` (critério "Guard simples de rota", Fase 4). */
export const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/app",
  beforeLoad: () => {
    if (!isAuthenticated()) {
      throw redirect({ to: "/login" });
    }
  },
  component: AppShellLayout,
});

export const appIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/app/today" });
  },
});

/**
 * Guard 2: rotas `/app/admin/*` exigem `session.permissions.canManageTeam`
 * (decisão 17, doc 08). Rota sem path próprio — só agrupa as rotas de
 * administração sob este guard.
 */
export const adminGuardRoute = createRoute({
  getParentRoute: () => appRoute,
  id: "admin-guard",
  beforeLoad: async () => {
    const response = await fetch("/api/users/me");
    const { session } = (await response.json()) as { session: Session };
    if (!session.permissions.canManageTeam) {
      throw redirect({ to: "/app/today" });
    }
  },
  component: Outlet,
});
