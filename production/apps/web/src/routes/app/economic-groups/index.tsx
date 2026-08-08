import { createRoute } from "@tanstack/react-router";
import { EconomicGroupDetailPage } from "../../../pages/economic-groups/EconomicGroupDetailPage.js";
import { EconomicGroupsPage } from "../../../pages/economic-groups/EconomicGroupsPage.js";
import { appRoute } from "../shell.js";

export const economicGroupsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/groups",
  component: EconomicGroupsPage,
});

export const economicGroupDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/groups/$groupId",
  component: EconomicGroupDetailPage,
});
