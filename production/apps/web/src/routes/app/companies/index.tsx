import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyCompaniesPage = lazyRouteComponent(
  () => import("../../../pages/companies/CompaniesPage.js"),
  "CompaniesPage",
);
const LazyCompanyDetailPage = lazyRouteComponent(
  () => import("../../../pages/companies/CompanyDetailPage.js"),
  "CompanyDetailPage",
);

export const companiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies",
  component: LazyCompaniesPage,
});

export const companyDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies/$companyId",
  component: LazyCompanyDetailPage,
});
