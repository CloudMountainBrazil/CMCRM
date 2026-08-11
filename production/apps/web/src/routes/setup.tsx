import { createRoute } from "@tanstack/react-router";
import { SetupLayout } from "../pages/setup/SetupLayout.js";
import { WelcomeStepPage } from "../pages/setup/WelcomeStepPage.js";
import { OrganizationStepPage } from "../pages/setup/OrganizationStepPage.js";
import { rootRoute } from "./root.js";

/**
 * Rota-layout `/setup` (evolução do Gate D, doc 08 Fase 5): monta o `SetupWizardProvider`
 * uma única vez. Fase 1 (doc 10 §3): só as 2 rotas que esta fase religa a dado real
 * (welcome/organization) — pipeline/ai/integrations/review voltam quando os módulos donos
 * existirem (doc 10 §2 item 9).
 */
export const setupLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  component: SetupLayout,
});

const setupChildRoutes = [
  createRoute({
    getParentRoute: () => setupLayoutRoute,
    path: "/welcome",
    component: WelcomeStepPage,
  }),
  createRoute({
    getParentRoute: () => setupLayoutRoute,
    path: "/organization",
    component: OrganizationStepPage,
  }),
];

export const setupRouteTree = setupLayoutRoute.addChildren(setupChildRoutes);
