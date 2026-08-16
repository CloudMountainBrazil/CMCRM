import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyEconomicGroupDetailPage = lazyRouteComponent(
  () => import("../../../pages/economic-groups/EconomicGroupDetailPage.js"),
  "EconomicGroupDetailPage",
);
const LazyEconomicGroupsPage = lazyRouteComponent(
  () => import("../../../pages/economic-groups/EconomicGroupsPage.js"),
  "EconomicGroupsPage",
);

export const economicGroupsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/groups",
  component: LazyEconomicGroupsPage,
});

export const economicGroupDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/groups/$groupId",
  component: LazyEconomicGroupDetailPage,
});
