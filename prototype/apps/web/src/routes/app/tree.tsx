import { createRoute } from "@tanstack/react-router";
import { StubPage } from "../../pages/StubPage";
import { ADMIN_ROUTES, APP_ROUTES } from "../config";
import { adminGuardRoute, appIndexRoute, appRoute } from "./shell";

const APP_PREFIX = "/app";

const appLeafRoutes = APP_ROUTES.map((routeDef) =>
  createRoute({
    getParentRoute: () => appRoute,
    path: routeDef.path.slice(APP_PREFIX.length),
    component: () => <StubPage title={routeDef.title} />,
  }),
);

const adminLeafRoutes = ADMIN_ROUTES.map((routeDef) =>
  createRoute({
    getParentRoute: () => adminGuardRoute,
    path: routeDef.path.slice(APP_PREFIX.length),
    component: () => <StubPage title={routeDef.title} />,
  }),
);

export const appRouteTree = appRoute.addChildren([
  appIndexRoute,
  ...appLeafRoutes,
  adminGuardRoute.addChildren(adminLeafRoutes),
]);
