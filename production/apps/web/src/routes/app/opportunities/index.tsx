import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyOpportunitiesPage = lazyRouteComponent(
  () => import("../../../pages/opportunities/OpportunitiesPage.js"),
  "OpportunitiesPage",
);
const LazyOpportunityDetailPage = lazyRouteComponent(
  () => import("../../../pages/opportunities/OpportunityDetailPage.js"),
  "OpportunityDetailPage",
);

const LazyUnassignedOpportunitiesPage = lazyRouteComponent(
  () => import("../../../pages/opportunities/UnassignedOpportunitiesPage.js"),
  "UnassignedOpportunitiesPage",
);

export const opportunitiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities",
  component: LazyOpportunitiesPage,
});

/**
 * F6 do doc 16 (D13) — a fila de oportunidades sem dono.
 *
 * Declarada ANTES da rota de detalhe no `addChildren` do router, e com caminho literal: o
 * `$opportunityId` casaria com `sem-dono` e abriria um detalhe de uma oportunidade inexistente.
 */
export const unassignedOpportunitiesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/sem-dono",
  component: LazyUnassignedOpportunitiesPage,
});

export const opportunityDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/$opportunityId",
  component: LazyOpportunityDetailPage,
});
