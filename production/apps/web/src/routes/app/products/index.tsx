import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { appRoute } from "../shell.js";

const LazyProductsPage = lazyRouteComponent(
  () => import("../../../pages/products/ProductsPage.js"),
  "ProductsPage",
);

export const productsListRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/products",
  /**
   * F4 do doc 16 (D37): o guard SAIU. Ele existia porque o catálogo viria do Pre-Sales; decidido
   * que catálogo não é sincronizado (D23), o que estava atrás do gate era o catálogo do próprio
   * CRM — barrar a tela dizia ao usuário que o dado dele dependia de uma integração que nunca ia
   * trazê-lo.
   */
  component: () => <LazyProductsPage />,
});
