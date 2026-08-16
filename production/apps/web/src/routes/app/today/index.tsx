import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyTodayPage = lazyRouteComponent(
  () => import("../../../pages/today/TodayPage.js"),
  "TodayPage",
);

export const todayRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/today",
  component: LazyTodayPage,
});
