import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyOpportunitiesPage = lazyRouteComponent(
  () => import("../../../pages/opportunities/OpportunitiesPage.js"),
  "OpportunitiesPage",
);
const LazyOpportunityDetailPage = lazyRouteComponent(
  () => import("../../../pages/opportunities/OpportunityDetailPage.js"),
  "OpportunityDetailPage",
);

const LazyUnassignedOpportunitiesPage = lazyRouteComponent(
  () => import("../../../pages/opportunities/UnassignedOpportunitiesPage.js"),
  "UnassignedOpportunitiesPage",
);

export const opportunitiesListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities",
  // A lista lê o recorte da própria URL (funil: etapa, moeda, responsável); o roteador só repassa.
  validateSearch: (search: Record<string, unknown>) => search as Record<string, string | undefined>,
  component: LazyOpportunitiesPage,
});

/**
 * F6 do doc 16 (D13) — a fila de oportunidades sem dono.
 *
 * Declarada ANTES da rota de detalhe no `addChildren` do router, e com caminho literal: o
 * `$opportunityId` casaria com `sem-dono` e abriria um detalhe de uma oportunidade inexistente.
 */
export const unassignedOpportunitiesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/sem-dono",
  component: LazyUnassignedOpportunitiesPage,
});

/**
 * `validateSearch` (decisão do dono, 11/10): sem ele o TanStack Router descarta a query, e o
 * `?tab=propostas` que `pages/proposals/ProposalsPage.tsx` já manda — mesmo idioma de
 * `routes/app/reports/index.tsx` — nunca chegaria à página. Aba inválida ou ausente é
 * resolvida em `OpportunityDetailPage.tsx` (cai na primeira aba), não aqui.
 */
export const opportunityDetailRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/opportunities/$opportunityId",
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: string; ganhar?: boolean; acao?: boolean } => ({
    tab: typeof search.tab === "string" ? search.tab : undefined,
    // CMPCP item 3: o router lê `?ganhar=1` como número; o `navigate` do sino manda "1".
    ganhar:
      search.ganhar === 1 || search.ganhar === "1" || search.ganhar === true ? true : undefined,
    // "Definir ação" do Meu Dia: abre direto o formulário da próxima ação.
    acao: search.acao === 1 || search.acao === "1" || search.acao === true ? true : undefined,
  }),
  component: LazyOpportunityDetailPage,
});
