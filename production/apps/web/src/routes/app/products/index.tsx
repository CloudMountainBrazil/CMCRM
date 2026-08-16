import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { IntegrationGate } from "../../../shell/IntegrationGate.js";
import { appRoute } from "../shell.js";

const LazyProductsPage = lazyRouteComponent(
  () => import("../../../pages/products/ProductsPage.js"),
  "ProductsPage",
);

export const productsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/products",
  /**
   * Fase 3 do doc 14 (escopo 4, D21): mesmo mecanismo do WhatsApp — o catálogo de produtos vem do
   * Pre-Sales, então a tela só abre com a integração habilitada. Acesso por URL direta é barrado
   * aqui, não só pelo menu.
   */
  component: () => (
    <IntegrationGate requires="productsProposals">
      <LazyProductsPage />
    </IntegrationGate>
  ),
});
