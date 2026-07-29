import { createRoute } from "@tanstack/react-router";
import { SetupLayout } from "../pages/setup/SetupLayout";
import { WelcomeStepPage } from "../pages/setup/WelcomeStepPage";
import { OrganizationStepPage } from "../pages/setup/OrganizationStepPage";
import { PipelineStepPage } from "../pages/setup/PipelineStepPage";
import { AiStepPage } from "../pages/setup/AiStepPage";
import { IntegrationsStepPage } from "../pages/setup/IntegrationsStepPage";
import { ReviewStepPage } from "../pages/setup/ReviewStepPage";
import { rootRoute } from "./root";

/**
 * Rota-layout `/setup` (Fase 5, doc 08): monta o `SetupWizardProvider` uma
 * única vez, preservando o progresso do wizard enquanto o usuário navega
 * entre as 6 rotas filhas (só o conteúdo interno, via `Outlet`, remonta).
 */
export const setupLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  component: SetupLayout,
});

const setupChildRoutes = [
  createRoute({ getParentRoute: () => setupLayoutRoute, path: "/welcome", component: WelcomeStepPage }),
  createRoute({ getParentRoute: () => setupLayoutRoute, path: "/organization", component: OrganizationStepPage }),
  createRoute({ getParentRoute: () => setupLayoutRoute, path: "/pipeline", component: PipelineStepPage }),
  createRoute({ getParentRoute: () => setupLayoutRoute, path: "/ai", component: AiStepPage }),
  createRoute({ getParentRoute: () => setupLayoutRoute, path: "/integrations", component: IntegrationsStepPage }),
  createRoute({ getParentRoute: () => setupLayoutRoute, path: "/review", component: ReviewStepPage }),
];

export const setupRouteTree = setupLayoutRoute.addChildren(setupChildRoutes);
