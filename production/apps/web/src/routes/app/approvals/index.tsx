import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyApprovalsPage = lazyRouteComponent(
  () => import("../../../pages/approvals/ApprovalsPage.js"),
  "ApprovalsPage",
);

export const approvalsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/approvals",
  component: LazyApprovalsPage,
});
