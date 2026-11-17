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
  /**
   * `validateSearch`: sem ele o TanStack Router não tipa nem preserva `?semDono=true`, que o card
   * "Contas sem dono" do Meu Dia manda. A leitura do valor é de `CompaniesPage` (filtro de dono).
   */
  validateSearch: (search: Record<string, unknown>): { semDono?: boolean } => ({
    semDono: search.semDono === true || search.semDono === "true" ? true : undefined,
  }),
  component: LazyCompaniesPage,
});

export const companyDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/companies/$companyId",
  component: LazyCompanyDetailPage,
});
