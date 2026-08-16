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

export const opportunitiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities",
  component: LazyOpportunitiesPage,
});

export const opportunityDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/$opportunityId",
  component: LazyOpportunityDetailPage,
});
