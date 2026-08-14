import { createRoute } from "@tanstack/react-router";
import { ProductsPage } from "../../../pages/products/ProductsPage.js";
import { IntegrationGate } from "../../../shell/IntegrationGate.js";
import { appRoute } from "../shell.js";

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
      <ProductsPage />
    </IntegrationGate>
  ),
});
