import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyReportsPage = lazyRouteComponent(
  () => import("../../../pages/reports/ReportsPage.js"),
  "ReportsPage",
);

/**
 * `validateSearch` (doc 14 Fase 5, escopo 5): sem ele o TanStack Router descarta a query, e
 * `?tab=pipeline-risco` — o link dos itens de menu "Pipeline em risco" e "Qualidade dos dados" —
 * nunca chegaria à página. É a outra metade da correção: o menu passou a mandar a aba, e a rota
 * precisa aceitá-la.
 */
export const reportsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/reports",
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
  }),
  component: LazyReportsPage,
});
