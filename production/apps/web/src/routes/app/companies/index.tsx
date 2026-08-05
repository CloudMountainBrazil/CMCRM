import { createRoute } from "@tanstack/react-router";
import { CompaniesPage } from "../../../pages/companies/CompaniesPage.js";
import { CompanyDetailPage } from "../../../pages/companies/CompanyDetailPage.js";
import { appRoute } from "../shell.js";

export const companiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies",
  component: CompaniesPage,
});

export const companyDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies/$companyId",
  component: CompanyDetailPage,
});
