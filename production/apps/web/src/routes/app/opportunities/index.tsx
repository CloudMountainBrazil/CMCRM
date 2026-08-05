import { createRoute } from "@tanstack/react-router";
import { OpportunitiesPage } from "../../../pages/opportunities/OpportunitiesPage.js";
import { OpportunityDetailPage } from "../../../pages/opportunities/OpportunityDetailPage.js";
import { appRoute } from "../shell.js";

export const opportunitiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities",
  component: OpportunitiesPage,
});

export const opportunityDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/$opportunityId",
  component: OpportunityDetailPage,
});
