import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyLeadDetailPage = lazyRouteComponent(
  () => import("../../../pages/leads/LeadDetailPage.js"),
  "LeadDetailPage",
);
const LazyLeadsPage = lazyRouteComponent(
  () => import("../../../pages/leads/LeadsPage.js"),
  "LeadsPage",
);

export const leadsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads",
  component: LazyLeadsPage,
});

export const leadDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/$leadId",
  component: LazyLeadDetailPage,
});
