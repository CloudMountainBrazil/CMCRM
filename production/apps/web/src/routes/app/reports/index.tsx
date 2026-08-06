import { createRoute } from "@tanstack/react-router";
import { ReportsPage } from "../../../pages/reports/ReportsPage.js";
import { appRoute } from "../shell.js";

export const reportsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/reports",
  component: ReportsPage,
});
