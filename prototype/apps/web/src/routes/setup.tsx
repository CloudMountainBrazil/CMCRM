import { createRoute } from "@tanstack/react-router";
import { StubPage } from "../pages/StubPage";
import { rootRoute } from "./root";
import { SETUP_ROUTES } from "./config";

export const setupRoutes = SETUP_ROUTES.map((routeDef) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: routeDef.path,
    component: () => <StubPage title={routeDef.title} />,
  }),
);
