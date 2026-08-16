import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyMyAccountPage = lazyRouteComponent(
  () => import("../../../pages/my-account/MyAccountPage.js"),
  "MyAccountPage",
);

export const myAccountRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/my-account",
  component: LazyMyAccountPage,
});
