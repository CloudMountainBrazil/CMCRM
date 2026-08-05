import { createRoute, redirect } from "@tanstack/react-router";
import { getBootstrapStatus } from "../api/organizations.js";
import { rootRoute } from "./root.js";

/**
 * Fase 1 (doc 10 §3): antes redirecionava sempre para `/app` (Fase 0, sem conceito de
 * "instalação nova"). Agora consulta `GET /organizations/bootstrap-status` (sem guard,
 * real) — nenhuma organização ainda -> `/setup/welcome` (primeiro acesso, como um
 * instalador); já existe pelo menos uma -> `/app` (guard de `appRoute` decide login).
 */
export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async () => {
    const { hasAnyOrganization } = await getBootstrapStatus();
    throw redirect({ to: hasAnyOrganization ? "/app" : "/setup/welcome" });
  },
});
