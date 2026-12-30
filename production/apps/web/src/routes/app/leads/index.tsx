import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyLeadDetailPage = lazyRouteComponent(
  () => import("../../../pages/leads/LeadDetailPage.js"),
  "LeadDetailPage",
);
const LazyLeadsPage = lazyRouteComponent(
  () => import("../../../pages/leads/LeadsPage.js"),
  "LeadsPage",
);

export const bidsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/licitacoes",
  component: lazyRouteComponent(
    () => import("../../../pages/licitacoes/LicitacoesPage.js"),
    "LicitacoesPage",
  ),
});

export const bidPairsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/licitacoes/pares",
  component: lazyRouteComponent(
    () => import("../../../pages/licitacoes/ParesPage.js"),
    "ParesPage",
  ),
});

export const bidDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/licitacoes/$entradaId",
  component: lazyRouteComponent(
    () => import("../../../pages/licitacoes/LicitacaoPage.js"),
    "LicitacaoPage",
  ),
});

export const supplierQueueRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/fornecedores",
  component: lazyRouteComponent(
    () => import("../../../pages/licitacoes/FornecedoresPage.js"),
    "FornecedoresPage",
  ),
});

export const leadsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads",
  component: LazyLeadsPage,
});

export const leadDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/leads/$leadId",
  component: LazyLeadDetailPage,
});
