import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyCommunicationsPage = lazyRouteComponent(
  () => import("../../../pages/communications/CommunicationsPage.js"),
  "CommunicationsPage",
);

export const communicationsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/communications",
  component: LazyCommunicationsPage,
});
