import { createRoute } from "@tanstack/react-router";
import { ApprovalsPage } from "../../../pages/approvals/ApprovalsPage.js";
import { appRoute } from "../shell.js";

export const approvalsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/approvals",
  component: ApprovalsPage,
});
