import { createRoute } from "@tanstack/react-router";
import { LeadDetailPage } from "../../../pages/leads/LeadDetailPage.js";
import { LeadsPage } from "../../../pages/leads/LeadsPage.js";
import { appRoute } from "../shell.js";

export const leadsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads",
  component: LeadsPage,
});

export const leadDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/$leadId",
  component: LeadDetailPage,
});
