import { createRoute, redirect } from "@tanstack/react-router";
import { getActiveUser } from "../../auth/oidc.js";
import { AppShellPage } from "../../pages/AppShellPage.js";
import { rootRoute } from "../root.js";

/**
 * Guard real (não o `localStorage.getItem("cmcrm.auth") === "true"` do protótipo Gate D):
 * exige uma sessão OIDC real e não expirada antes de renderizar o App Shell (doc 10 §3).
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
  component: AppShellPage,
});
