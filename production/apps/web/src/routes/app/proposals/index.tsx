import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyProposalsPage = lazyRouteComponent(
  () => import("../../../pages/proposals/ProposalsPage.js"),
  "ProposalsPage",
);

/**
 * Decisão do dono, 11/10/2026: o item de menu "Propostas" (`shell/nav.ts`, visível só com a
 * integração Pre-Sales ligada) já apontava para `/app/proposals` — mas a rota nunca existiu, e
 * o clique devolvia "Not Found". Lista global de propostas de todas as oportunidades.
 */
export const proposalsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/proposals",
  component: LazyProposalsPage,
});
