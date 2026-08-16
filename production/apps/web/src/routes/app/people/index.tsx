import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyPeoplePage = lazyRouteComponent(
  () => import("../../../pages/people/PeoplePage.js"),
  "PeoplePage",
);
const LazyPersonDetailPage = lazyRouteComponent(
  () => import("../../../pages/people/PersonDetailPage.js"),
  "PersonDetailPage",
);

export const peopleListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people",
  component: LazyPeoplePage,
});

export const personDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/people/$personId",
  component: LazyPersonDetailPage,
});
